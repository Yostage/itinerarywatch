/* Sea-route pathfinder for itinerary maps.

   Loads public/water-mask.bin (global 0.05° land/water grid built by
   scripts/build-water-mask.mjs) and runs A* between two ports over a local
   window of that grid. Land is passable but heavily penalized, so the path
   threads narrow straits the coarse grid can't resolve (harbors, fjords,
   the Inside Passage) yet never shortcuts across real landmasses. Water
   adjacent to land carries a mild penalty to keep lines a bit offshore.

   API: SeaRouter.route([lat,lng], [lat,lng]) → Promise<[[lat,lng],...] | null>
   (null when the mask is unavailable or the window would be too large). */
(function () {
  let W = 0, H = 0, RES = 0.05, mask = null;
  let loading = null;
  const memo = new Map();

  function ensureLoaded() {
    if (!loading) {
      loading = fetch('water-mask.bin')
        .then((r) => { if (!r.ok) throw new Error(`water-mask ${r.status}`); return r.arrayBuffer(); })
        .then((buf) => {
          const head = new DataView(buf, 0, 12);
          if (head.getUint32(0, true) !== 0x574d4b31) throw new Error('bad water-mask magic');
          W = head.getUint32(4, true); H = head.getUint32(8, true); RES = 360 / W;
          mask = new Uint8Array(buf, 12);
        });
    }
    return loading;
  }

  const isLand = (c, r) => {
    if (r < 0 || r >= H) return true;
    if (c < 0) c += W; else if (c >= W) c -= W;
    const idx = r * W + c;
    return (mask[idx >> 3] & (0x80 >> (idx & 7))) !== 0;
  };
  const latOfRow = (r) => 90 - (r + 0.5) * RES;
  const lonOfCol = (c) => -180 + (c + 0.5) * RES;
  const cellOf = (lat, lon) => [Math.floor((lon + 180) / RES), Math.floor((90 - lat) / RES)];

  // Terrain cost multipliers. LAND is high enough that crossing 80 km of
  // island always loses to a few hundred km of open-water detour, but a
  // couple of cells of unresolved harbor/fjord "land" stays cheap.
  const OPEN = 1, COAST = 1.6, LAND = 14;
  function terrain(c, r) {
    if (isLand(c, r)) return LAND;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if ((dc || dr) && isLand(c + dc, r + dr)) return COAST;
    }
    return OPEN;
  }

  function astar(a, b) {
    const [ac, ar] = cellOf(a[0], a[1]);
    const [bc, br] = cellOf(b[0], b[1]);
    const span = Math.max(Math.abs(ac - bc), Math.abs(ar - br));
    const pad = Math.max(40, Math.ceil(span * 0.6));
    const c0 = Math.min(ac, bc) - pad, c1 = Math.max(ac, bc) + pad;
    const r0 = Math.max(0, Math.min(ar, br) - pad), r1 = Math.min(H - 1, Math.max(ar, br) + pad);
    const w = c1 - c0 + 1, h = r1 - r0 + 1;
    if (w * h > 1.6e6) return null; // absurdly long leg; let caller fall back

    const xs = new Float64Array(h); // horizontal cell width by row, in cell units
    let xsMin = 1;
    for (let r = 0; r < h; r++) {
      xs[r] = Math.max(0.05, Math.cos(latOfRow(r0 + r) * Math.PI / 180));
      if (xs[r] < xsMin) xsMin = xs[r];
    }
    const terr = new Uint8Array(w * h); // 0 unknown, else multiplier*10
    const tmul = (c, r) => {
      const i = r * w + c;
      if (!terr[i]) terr[i] = terrain(c0 + c, r0 + r) * 10;
      return terr[i] / 10;
    };

    const N = w * h;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    // binary min-heap of [f, node], grown on demand
    let heapCap = 1 << 14;
    let heapF = new Float64Array(heapCap), heapN = new Int32Array(heapCap);
    let heapLen = 0;
    const push = (f, n) => {
      if (heapLen === heapCap) {
        heapCap *= 2;
        const nf = new Float64Array(heapCap), nn = new Int32Array(heapCap);
        nf.set(heapF); nn.set(heapN);
        heapF = nf; heapN = nn;
      }
      let i = heapLen++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapF[i] = heapF[p]; heapN[i] = heapN[p]; i = p;
      }
      heapF[i] = f; heapN[i] = n;
    };
    const pop = () => {
      const top = heapN[0];
      const f = heapF[--heapLen], n = heapN[heapLen];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heapLen && heapF[l] < f) m = l;
        if (r < heapLen && heapF[r] < (m === i ? f : heapF[m])) m = r;
        if (m === i) break;
        heapF[i] = heapF[m]; heapN[i] = heapN[m]; i = m;
      }
      heapF[i] = f; heapN[i] = n;
      return top;
    };

    const start = (ar - r0) * w + (ac - c0), goal = (br - r0) * w + (bc - c0);
    const hcost = (c, r) => Math.hypot((c - (bc - c0)) * xsMin, r - (br - r0));
    dist[start] = 0;
    push(hcost(ac - c0, ar - r0), start);
    while (heapLen) {
      const n = pop();
      if (n === goal) break;
      const nc = n % w, nr = (n / w) | 0;
      const d = dist[n];
      const mHere = tmul(nc, nr);
      for (let dr = -1; dr <= 1; dr++) {
        const r2 = nr + dr;
        if (r2 < 0 || r2 >= h) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (!dc && !dr) continue;
          const c2 = nc + dc;
          if (c2 < 0 || c2 >= w) continue;
          const n2 = r2 * w + c2;
          const step = Math.hypot(dc * xs[r2], dr) * (mHere + tmul(c2, r2)) / 2;
          const nd = d + step;
          if (nd < dist[n2]) {
            dist[n2] = nd; prev[n2] = n;
            push(nd + hcost(c2, r2) * 1.02, n2);
          }
        }
      }
    }
    if (prev[goal] === -1 && goal !== start) return null;
    const cells = [];
    for (let n = goal; n !== -1; n = prev[n]) cells.push([c0 + (n % w), r0 + ((n / w) | 0)]);
    cells.reverse();
    return cells;
  }

  // Greedy line-of-sight simplification: replace runs of cells with straight
  // segments wherever the segment stays on open water; keep the raw cells in
  // land-threading sections so straits stay threaded.
  function waterClear(x1, y1, x2, y2) {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2.5) + 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (isLand(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t))) return false;
    }
    return true;
  }
  function simplify(cells) {
    const out = [cells[0]];
    let i = 0;
    while (i < cells.length - 1) {
      let j = i + 1;
      while (j + 1 < cells.length && waterClear(cells[i][0], cells[i][1], cells[j + 1][0], cells[j + 1][1])) j++;
      out.push(cells[j]);
      i = j;
    }
    return out;
  }

  function chaikin(pts, iterations) {
    for (let it = 0; it < iterations; it++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
        next.push([x1 * 0.75 + x2 * 0.25, y1 * 0.75 + y2 * 0.25]);
        next.push([x1 * 0.25 + x2 * 0.75, y1 * 0.25 + y2 * 0.75]);
      }
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    return pts;
  }

  async function route(a, b) {
    try { await ensureLoaded(); } catch { return null; }
    const key = a[0].toFixed(3) + ',' + a[1].toFixed(3) + '|' + b[0].toFixed(3) + ',' + b[1].toFixed(3);
    if (memo.has(key)) return memo.get(key);
    let result = null;
    const cells = astar(a, b);
    if (cells && cells.length >= 2) {
      const pts = chaikin(simplify(cells), 2)
        .map(([c, r]) => [latOfRow(r), lonOfCol(c)]);
      result = [a, ...pts.slice(1, -1), b];
    }
    memo.set(key, result);
    return result;
  }

  window.SeaRouter = { route, ensureLoaded };
})();
