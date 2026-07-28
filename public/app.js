/* ItineraryWatch frontend — no framework, hash routing. */
const $app = document.getElementById('app');
const $pollBtn = document.getElementById('pollBtn');
const $pollBanner = document.getElementById('pollBanner');

// Cabin categories vary by cruise line; column order for known codes, labels
// come from the data itself (each pricing entry carries its title).
// Interleaved so each line's own order survives (NCL: INSIDE→STUDIO,
// Celebrity: INTERIOR→DELUXE; BALCONY is shared).
const CAT_ORDER = [
  'INSIDE', 'INTERIOR', 'OCEANVIEW', 'OUTSIDE', 'BALCONY', 'MINISUITE',
  'CONCIERGE', 'AQUA', 'HAVEN', 'DELUXE', 'STUDIO',
];
const CAT_FALLBACK = {
  INSIDE: 'Inside', OCEANVIEW: 'Ocean', BALCONY: 'Balcony', MINISUITE: 'Club Balc.',
  HAVEN: 'Haven', STUDIO: 'Studio', INTERIOR: 'Interior', OUTSIDE: 'Ocean View',
  CONCIERGE: 'Concierge', AQUA: 'AquaClass', DELUXE: 'Suite',
};
function catColumns(sailings) {
  const seen = new Map(); // code -> label
  for (const s of sailings) {
    for (const [code, p] of Object.entries(s.pricing || {})) {
      if (!seen.has(code)) seen.set(code, p.title || CAT_FALLBACK[code] || code);
    }
  }
  const codes = [...seen.keys()].sort((a, b) => {
    const ia = CAT_ORDER.indexOf(a), ib = CAT_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return codes.map((code) => [code, seen.get(code)]);
}

const lineSite = (line) => ({
  ncl: 'ncl.com', celebrity: 'celebritycruises.com',
  viking: 'vikingcruises.com', virgin: 'virginvoyages.com',
}[line] ?? 'cruise line site');

// Brand-colored monogram badges (no external logo assets — works offline).
const lineIcon = (line) => ({
  ncl: '<span class="lineicon li-ncl">NCL</span>',
  celebrity: '<span class="lineicon li-celebrity">X</span>',
  viking: '<span class="lineicon li-viking">VIK</span>',
  virgin: '<span class="lineicon li-virgin">VV</span>',
}[line] ?? '');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const fmtMoney = (n) => n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US');
const fmtDate = (s) => {
  if (!s) return '—';
  // Date-only strings would parse as UTC midnight and render a day early.
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T00:00:00' : s);
  return isNaN(d) ? s : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const fmtAgo = (s) => {
  if (!s) return 'never';
  const mins = (Date.now() - new Date(s).getTime()) / 60000;
  if (mins < 1) return 'just now';
  if (mins < 60) return `${Math.round(mins)} min ago`;
  if (mins < 60 * 36) return `${Math.round(mins / 60)} h ago`;
  return fmtDate(s);
};

/* ---------- local state (shortlist, last visit) ---------- */
const shortlist = {
  get: () => { try { return JSON.parse(localStorage.getItem('iw-shortlist') ?? '[]'); } catch { return []; } },
  has: (id) => shortlist.get().includes(id),
  toggle(id) {
    const l = this.get();
    const i = l.indexOf(id);
    if (i === -1) l.push(id); else l.splice(i, 1);
    localStorage.setItem('iw-shortlist', JSON.stringify(l));
  },
};
window.togglePin = (id, ev) => {
  ev?.stopPropagation();
  shortlist.toggle(id);
  // A full re-render would collapse expanded sailings tables — update the
  // star(s) in place instead. The shortlist view is the exception: an
  // un-pinned sailing must drop its column.
  if (location.hash.startsWith('#/shortlist')) { render(); return; }
  const on = shortlist.has(id);
  document.querySelectorAll(`[data-star="${CSS.escape(id)}"]`).forEach((btn) => {
    btn.classList.toggle('on', on);
    btn.textContent = on ? '★' : '☆';
    btn.title = on ? 'Remove from shortlist' : 'Add to shortlist';
  });
};
const starBtn = (id) =>
  `<button class="star ${shortlist.has(id) ? 'on' : ''}" data-star="${esc(id)}"
     title="${shortlist.has(id) ? 'Remove from shortlist' : 'Add to shortlist'}"
     onclick="togglePin('${esc(id)}', event)">${shortlist.has(id) ? '★' : '☆'}</button>`;

const getLastVisit = () => localStorage.getItem('iw-lastVisit');
const markVisited = () => localStorage.setItem('iw-lastVisit', new Date().toISOString());

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ---------- poll status ---------- */
let statusTimer = null;
let wasRunning = false;

async function refreshStatus() {
  try {
    const st = await api('/status');
    if (st.running) {
      $pollBanner.hidden = false;
      $pollBanner.className = 'poll-banner';
      $pollBanner.textContent = `⏳ Checking NCL… ${st.progress || ''}`;
      $pollBtn.disabled = true;
      wasRunning = true;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(refreshStatus, 1500);
    } else {
      $pollBtn.disabled = false;
      if (st.lastRun?.status === 'failed') {
        $pollBanner.hidden = false;
        $pollBanner.className = 'poll-banner error';
        $pollBanner.textContent = `⚠ Last poll failed ${fmtAgo(st.lastRun.finished_at)}: ${st.lastRun.error}`;
      } else {
        $pollBanner.hidden = true;
      }
      if (wasRunning) { wasRunning = false; render(); }
    }
  } catch { /* server briefly unavailable; retry on next action */ }
}

$pollBtn.addEventListener('click', async () => {
  try { await api('/poll', { method: 'POST' }); } catch { /* already running */ }
  refreshStatus();
});

/* ---------- price history chart ---------- */
// Series per cabin category, reconstructed from baseline + change rows +
// poll snapshots + current state. Prices are step functions: a value holds
// until the next event, so the chart draws step-after lines.
function buildPriceSeries(s) {
  const perCat = {};
  const push = (cat, t, v) => {
    const ts = +new Date(t);
    if (!Number.isFinite(ts)) return;
    (perCat[cat] ??= []).push({ t: ts, v });
  };
  const chrono = [...s.changes].reverse();
  const baseline = chrono.find((c) => c.type === 'NEW_SAILING');
  if (baseline?.new?.pricing) {
    for (const [cat, p] of Object.entries(baseline.new.pricing)) {
      push(cat, baseline.detectedAt, p.status === 'AVAILABLE' ? p.combinedPrice : null);
    }
  }
  for (const c of chrono) {
    if ((c.type === 'PRICE_CHANGED' || c.type === 'AVAILABILITY_CHANGED') && c.new?.category) {
      push(c.new.category, c.detectedAt, c.new.status === 'AVAILABLE' ? c.new.combinedPrice : null);
    }
  }
  for (const snap of s.snapshots ?? []) {
    for (const [cat, p] of Object.entries(snap.pricing ?? {})) {
      push(cat, snap.at, p.status === 'AVAILABLE' ? p.combinedPrice : null);
    }
  }
  for (const [cat, p] of Object.entries(s.pricing ?? {})) {
    push(cat, Date.now(), p.status === 'AVAILABLE' ? p.combinedPrice : null);
  }
  for (const cat of Object.keys(perCat)) {
    perCat[cat].sort((a, b) => a.t - b.t);
    if (!perCat[cat].some((pt) => pt.v != null)) delete perCat[cat];
  }
  return perCat;
}

function renderPriceChart(s) {
  const perCat = buildPriceSeries(s);
  const cats = catColumns([{ pricing: s.pricing }]).filter(([code]) => perCat[code]);
  for (const code of Object.keys(perCat)) {
    if (!cats.some(([c]) => c === code)) cats.push([code, perCat[code].title ?? code]);
  }
  if (!cats.length) return '';
  const W = 660, H = 220, M = { t: 12, r: 92, b: 24, l: 46 };
  const allPts = cats.flatMap(([code]) => perCat[code]);
  const t0 = Math.min(...allPts.map((p) => p.t));
  const t1 = Math.max(...allPts.map((p) => p.t));
  const vals = allPts.map((p) => p.v).filter((v) => v != null);
  let v0 = Math.min(...vals), v1 = Math.max(...vals);
  if (v0 === v1) { v0 -= 100; v1 += 100; }
  const pad = (v1 - v0) * 0.08;
  v0 -= pad; v1 += pad;
  const x = (t) => M.l + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - M.l - M.r);
  const y = (v) => M.t + (1 - (v - v0) / (v1 - v0)) * (H - M.t - M.b);

  const yTicks = [];
  for (let i = 0; i <= 3; i++) yTicks.push(v0 + ((v1 - v0) * i) / 3);
  const xTicks = [t0, (t0 + t1) / 2, t1];
  const fmtTick = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  const paths = cats.map(([code], i) => {
    const slot = (i % 6) + 1;
    let d = '';
    let prev = null;
    for (const pt of perCat[code]) {
      if (pt.v == null) { prev = null; continue; }
      const px = x(pt.t).toFixed(1), py = y(pt.v).toFixed(1);
      if (prev == null) d += `M${px},${py}`;
      else d += `H${px}V${py}`; // step-after
      prev = pt;
    }
    return d ? `<path d="${d}" fill="none" stroke="var(--viz-${slot})" stroke-width="2" stroke-linejoin="round"/>` : '';
  }).join('');

  // direct end labels, collision-nudged (relief for light-mode contrast WARN)
  const ends = cats.map(([code, name], i) => {
    const lastReal = [...perCat[code]].reverse().find((p) => p.v != null);
    return lastReal ? { name: CAT_FALLBACK[code] ?? name, slot: (i % 6) + 1, v: lastReal.v, y: y(lastReal.v) } : null;
  }).filter(Boolean).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) {
    if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
  }
  const endLabels = ends.map((e) =>
    `<text x="${W - M.r + 6}" y="${e.y + 3.5}" font-size="10" fill="var(--viz-${e.slot})" font-weight="600">${esc(e.name)} ${fmtMoney(e.v)}</text>`
  ).join('');

  const legend = cats.length >= 2
    ? `<div class="chart-legend">${cats.map(([, name], i) =>
        `<span><span class="dot" style="background:var(--viz-${(i % 6) + 1})"></span>${esc(name)}</span>`).join('')}</div>`
    : '';

  const dataAttr = esc(JSON.stringify({
    cats: cats.map(([code, name], i) => ({ code, name, slot: (i % 6) + 1 })),
    perCat, t0, t1, v0, v1, W, H, M,
  }));

  return `<div class="card chart-card" id="priceChart" data-chart="${dataAttr}">
    <h3 style="margin:.2rem 0 .5rem;font-size:.95rem">Price history <span class="hint">(per person, builds with each poll)</span></h3>
    ${legend}
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      ${yTicks.map((v) => `<line x1="${M.l}" x2="${W - M.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--viz-grid)" stroke-width="1"/>
        <text x="${M.l - 6}" y="${y(v) + 3.5}" font-size="10" text-anchor="end" fill="var(--muted)">${fmtMoney(v)}</text>`).join('')}
      ${xTicks.map((t) => `<text x="${x(t).toFixed(1)}" y="${H - 6}" font-size="10" text-anchor="middle" fill="var(--muted)">${esc(fmtTick(t))}</text>`).join('')}
      <line x1="${M.l}" x2="${W - M.r}" y1="${H - M.b}" y2="${H - M.b}" stroke="var(--viz-axis)" stroke-width="1"/>
      ${paths}
      ${endLabels}
      <line id="chartCross" y1="${M.t}" y2="${H - M.b}" stroke="var(--viz-axis)" stroke-width="1" visibility="hidden"/>
    </svg>
    <div class="chart-tip" id="chartTip" hidden></div>
  </div>`;
}

// hover: crosshair + tooltip of each series' value at that time
function wireChartHover() {
  const card = document.getElementById('priceChart');
  if (!card) return;
  const data = JSON.parse(card.dataset.chart);
  const svg = card.querySelector('svg');
  const cross = card.querySelector('#chartCross');
  const tip = card.querySelector('#chartTip');
  const { t0, t1, W, M } = data;
  svg.addEventListener('mousemove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const fx = ((ev.clientX - rect.left) / rect.width) * W;
    if (fx < M.l || fx > W - M.r) { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; return; }
    const t = t0 + ((fx - M.l) / (W - M.l - M.r)) * (t1 - t0);
    cross.setAttribute('x1', fx); cross.setAttribute('x2', fx);
    cross.setAttribute('visibility', 'visible');
    const rows = data.cats.map((c) => {
      const pts = data.perCat[c.code];
      let cur = null;
      for (const p of pts) { if (p.t <= t) cur = p; else break; }
      return `<div><span class="dot" style="background:var(--viz-${c.slot});display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:4px"></span><span class="cat">${esc(c.name)}</span> ${cur && cur.v != null ? fmtMoney(cur.v) : '—'}</div>`;
    }).join('');
    tip.innerHTML = `<div class="cat">${new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</div>${rows}`;
    tip.hidden = false;
    const cardRect = card.getBoundingClientRect();
    const left = ev.clientX - cardRect.left + 14;
    tip.style.left = Math.min(left, cardRect.width - tip.offsetWidth - 8) + 'px';
    tip.style.top = (ev.clientY - cardRect.top + 10) + 'px';
  });
  svg.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}

/* ---------- change descriptions ---------- */
function priceDelta(oldP, newP) {
  if (oldP == null || newP == null) return '';
  return newP > oldP
    ? `<span class="up">▲ ${fmtMoney(newP - oldP)}</span>`
    : `<span class="down">▼ ${fmtMoney(oldP - newP)}</span>`;
}

function describeChange(c) {
  const catName = () => c.new?.title ?? c.old?.title ?? CAT_FALLBACK[c.new?.category] ?? c.new?.category ?? '';
  switch (c.type) {
    case 'NEW_ITINERARY':
      return { cls: 'add', tag: 'New itinerary', html: `${esc(c.new?.title ?? c.itineraryCode)}` };
    case 'NEW_SAILING':
      return {
        cls: 'add', tag: 'New sailing',
        html: `${fmtDate(c.new?.sailStart)} <span class="arrow">→</span> ${fmtDate(c.new?.sailEnd)}`,
      };
    case 'SAILING_REMOVED':
      return { cls: 'del', tag: 'Sailing removed', html: `${fmtDate(c.old?.sailStart)}` };
    case 'ITINERARY_UNLISTED':
      return { cls: 'del', tag: 'Unlisted', html: `${esc(c.old?.title ?? c.itineraryCode)} no longer appears in any watch` };
    case 'PRICE_CHANGED':
      return {
        cls: 'mod', tag: 'Price',
        html: `<span class="delta">${esc(catName(c.new?.category))} ${c.sailStart ? esc(fmtDate(c.sailStart)) + ': ' : ''}` +
          `${fmtMoney(c.old?.combinedPrice)} <span class="arrow">→</span> ${fmtMoney(c.new?.combinedPrice)} ` +
          `${priceDelta(c.old?.combinedPrice, c.new?.combinedPrice)}</span>`,
      };
    case 'AVAILABILITY_CHANGED':
      return {
        cls: 'mod', tag: 'Availability',
        html: `${esc(catName(c.new?.category))} ${c.sailStart ? esc(fmtDate(c.sailStart)) + ': ' : ''}` +
          `${esc(c.old?.statusText || c.old?.status)} <span class="arrow">→</span> ${esc(c.new?.statusText || c.new?.status)}`,
      };
    case 'DAY_CHANGED': {
      const when = c.sailStart ? ` · sailing ${fmtDate(c.sailStart)}` : '';
      const ddCard = (d) => {
        if (!d) return '';
        const bits = [d.title ?? d.type];
        if (d.schedule) bits.push(d.schedule);
        if (d.tender) bits.push('tender');
        if (d.overnight) bits.push('overnight');
        return esc(bits.join(' · '));
      };
      if (!c.old) {
        return { cls: 'add', tag: 'Day added', html: `<span class="daydiff">Day ${c.new?.day} <span class="dd new">${ddCard(c.new)}</span></span>${esc(when)}` };
      }
      if (!c.new) {
        return { cls: 'del', tag: 'Day removed', html: `<span class="daydiff">Day ${c.old?.day} <span class="dd old">${ddCard(c.old)}</span></span>${esc(when)}` };
      }
      return {
        cls: 'mod', tag: 'Day changed',
        html: `<span class="daydiff">Day ${c.new.day} <span class="dd old">${ddCard(c.old)}</span><span class="arrow">→</span><span class="dd new">${ddCard(c.new)}</span></span>${esc(when)}`,
      };
    }
    case 'ITINERARY_CHANGED': {
      const bits = Object.keys(c.new || {}).map((f) => {
        if (f === 'ports' && Array.isArray(c.old?.ports) && Array.isArray(c.new?.ports)) {
          // visual route diff: dropped ports struck out, added ports green
          const oldSet = new Set(c.old.ports);
          const newSet = new Set(c.new.ports);
          const route = [
            ...c.new.ports.map((p) => oldSet.has(p) ? esc(p) : `<span class="route-add">${esc(p)}</span>`),
            ...c.old.ports.filter((p) => !newSet.has(p)).map((p) => `<span class="route-del">${esc(p)}</span>`),
          ];
          return `route: ${route.join(' · ')}`;
        }
        const show = (v) => Array.isArray(v) ? v.join(', ') : String(v ?? '—');
        return `${esc(f)}: <span class="dd old">${esc(show(c.old?.[f]))}</span> <span class="arrow">→</span> <span class="dd new">${esc(show(c.new?.[f]))}</span>`;
      });
      return { cls: 'mod', tag: 'Itinerary changed', html: bits.join('<br>') };
    }
    default:
      return { cls: '', tag: c.type, html: '' };
  }
}

function changeRow(c, { showItinerary = true } = {}) {
  const d = describeChange(c);
  const context = [];
  if (showItinerary && c.itineraryCode) {
    context.push(`<a href="#/itinerary/${esc(c.itineraryCode)}">${esc(c.itineraryTitle || c.itineraryCode)}${c.ship ? ' · ' + esc(c.ship) : ''}</a>`);
  }
  if (c.sailingId) context.push(`<a href="#/sailing/${esc(c.sailingId)}">sailing →</a>`);
  return `<div class="change">
    <span class="tag ${d.cls}">${esc(d.tag)}</span>
    <span class="what">${d.html}${context.length ? `<span class="itin">${context.join(' · ')}</span>` : ''}</span>
    <time>${esc(fmtAgo(c.detectedAt))}</time>
  </div>`;
}

/* ---------- views ---------- */
async function viewHome() {
  const lv = getLastVisit();
  const watches = await api('/watches' + (lv ? `?since=${encodeURIComponent(lv)}` : ''));
  document.title = 'ItineraryWatch';
  if (!watches.length) {
    $app.innerHTML = `
      <div class="empty">
        <div class="big">🛳️</div>
        <p>No watches yet. Save an NCL cruise search and ItineraryWatch will track its sailings, prices, and changes.</p>
        <p><a class="btn" href="#/new">Add your first watch</a></p>
      </div>`;
    return;
  }
  $app.innerHTML = `
    <div class="page-head">
      <h1>Watches</h1>
      <a class="btn small" href="#/new">+ Add watch</a>
    </div>
    <div class="watch-grid">
      ${watches.map((w) => `
        <div class="card watch-card" onclick="location.hash='#/watch/${w.id}'">
          <h2>${esc(w.name)} ${w.recentChanges ? `<span class="chip badge">${w.recentChanges} new</span>` : ''}</h2>
          <div class="chips">${paramChips(w)}</div>
          <div class="meta">
            ${w.stats?.fromPrice != null ? `<span class="price"><span class="from">from</span> ${fmtMoney(w.stats.fromPrice)}</span>` : ''}
            ${w.stats?.nextSail ? `<span>next sails ${esc(fmtDate(w.stats.nextSail))}</span>` : ''}
            ${w.stats?.bestDrop ? `<span class="delta"><span class="down">▼ ${fmtMoney(w.stats.bestDrop)}</span> this week</span>` : ''}
          </div>
          <div class="meta">
            <span>${w.itineraryCount} itinerar${w.itineraryCount === 1 ? 'y' : 'ies'}</span>
            <span>checked ${esc(fmtAgo(w.lastPolledAt))}</span>
            ${w.active ? '' : '<span>⏸ paused</span>'}
          </div>
        </div>`).join('')}
    </div>`;
}

function paramChips(w) {
  const lineChip = w.lineLabel ? `<span class="chip">${lineIcon(w.line)}${esc(w.lineLabel)}</span>` : '';
  return lineChip + (w.chips || []).map((c) => `<span class="chip neutral">${esc(c)}</span>`).join('');
}

function sailingsTable(it) {
  const rows = it.sailings.filter((s) => !s.removedAt);
  if (!rows.length) return '<div class="sailings-wrap"><p class="hint" style="padding:.6rem .9rem">No sailings currently bookable.</p></div>';
  const cols = catColumns(rows);
  return `<div class="sailings-wrap"><table class="sailings">
    <thead><tr><th>Sails</th>${cols.map(([, name]) => `<th>${esc(name)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map((s) => {
        const lv = getLastVisit();
        const isNew = lv ? s.firstSeen > lv : (it.firstSeen && s.firstSeen > it.firstSeen);
        return `<tr>
          <td>${starBtn(s.sailingId)}<a href="#/sailing/${esc(s.sailingId)}">${esc(fmtDate(s.sailStart))}</a>${isNew ? ' <span class="new-flag">NEW</span>' : ''}</td>
          ${cols.map(([code]) => {
            const p = s.pricing?.[code];
            if (!p) return '<td>—</td>';
            if (p.status === 'AVAILABLE') {
              // some lines (Viking) report a category as bookable without a price
              return `<td>${p.combinedPrice != null ? fmtMoney(p.combinedPrice) : '<span class="new-flag">✓</span>'}</td>`;
            }
            if (p.status === 'SOLD_OUT') return '<td class="soldout">Sold out</td>';
            return `<td class="solo">${esc(p.statusText || p.status)}</td>`;
          }).join('')}
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>`;
}

function itineraryCard(it, { expandable = true, noSailings = false } = {}) {
  const img = it.image
    ? `<img src="${esc(it.image)}" alt="" loading="lazy">`
    : '<div class="noimg"></div>';
  return `<div class="card itin-card" id="itin-${esc(it.code)}">
    <div class="itin-head" ${expandable ? `onclick="toggleSailings('${esc(it.code)}')"` : ''}>
      ${img}
      <div class="itin-body">
        <span class="ship">${esc(it.ship ?? '')}${it.line ? ` ${lineIcon(it.line)}` : ''}</span>
        <h3>${esc(it.title)}</h3>
        <div class="ports">${esc((it.ports || []).join(' · '))}</div>
        <div class="row">
          <span class="price">${it.fromPrice != null ? `<span class="from">from</span> ${fmtMoney(it.fromPrice)}` : ''}</span>
          <span class="count">${it.sailingCount} sailing${it.sailingCount === 1 ? '' : 's'}</span>
          <a href="#/itinerary/${esc(it.code)}" onclick="event.stopPropagation()">History</a>
          <a href="${esc(it.nclUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(lineSite(it.line))} ↗</a>
        </div>
      </div>
    </div>
    <div class="sailings-holder" ${expandable ? 'hidden' : ''} data-code="${esc(it.code)}">${sailingsTable(it)}</div>
  </div>`;
}

window.toggleSailings = (code) => {
  const el = document.querySelector(`#itin-${CSS.escape(code)} .sailings-holder`);
  if (el) el.hidden = !el.hidden;
};

async function viewWatch(id) {
  const { watch, itineraries } = await api(`/watches/${id}/results`);
  document.title = `${watch.name} — ItineraryWatch`;

  const state = { sort: 'price', months: new Set(), maxPrice: null, panel: false };
  const allMonths = [...new Set(itineraries.flatMap((it) =>
    it.sailings.filter((s) => !s.removedAt && s.sailStart).map((s) => String(s.sailStart).slice(0, 7))))].sort();
  const monthLabel = (ym) => fmtDate(ym + '-01').replace(/^(\w+) \d+, /, '$1 ');

  const minAvail = (s) => {
    const prices = Object.values(s.pricing || {})
      .filter((p) => p.status === 'AVAILABLE' && p.combinedPrice != null)
      .map((p) => p.combinedPrice);
    return prices.length ? Math.min(...prices) : null;
  };
  const applyFilters = () => itineraries.map((it) => {
    const sailings = it.sailings.filter((s) => {
      if (s.removedAt) return true; // removed rows stay visible (struck through)
      if (state.months.size && !state.months.has(String(s.sailStart ?? '').slice(0, 7))) return false;
      if (state.maxPrice != null) {
        const m = minAvail(s);
        if (m == null || m > state.maxPrice) return false;
      }
      return true;
    });
    const active = sailings.filter((s) => !s.removedAt);
    const prices = active.map(minAvail).filter((v) => v != null);
    return { ...it, sailings, sailingCount: active.length, fromPrice: prices.length ? Math.min(...prices) : null };
  }).filter((it) => it.sailingCount > 0 || (!state.months.size && state.maxPrice == null));

  const sorters = {
    price: (a, b) => (a.fromPrice ?? 1e9) - (b.fromPrice ?? 1e9),
    duration: (a, b) => (a.durationDays ?? 0) - (b.durationDays ?? 0),
    date: (a, b) => String(a.sailings[0]?.sailStart ?? '9').localeCompare(String(b.sailings[0]?.sailStart ?? '9')),
    title: (a, b) => String(a.title).localeCompare(String(b.title)),
  };

  const renderList = () => {
    const list = applyFilters().sort(sorters[state.sort] ?? sorters.price);
    document.getElementById('itinList').innerHTML = list.length
      ? list.map((it) => itineraryCard(it)).join('')
      : `<div class="empty"><p>${watch.lastPolledAt ? 'Nothing matches the current filters.' : '⏳ First check is running — results will appear shortly.'}</p></div>`;
  };

  $app.innerHTML = `
    <div class="page-head">
      <h1>${esc(watch.name)}</h1>
      <button class="btn small" id="pollWatch">Poll this watch</button>
      <a class="btn small ghost" href="#/edit/${watch.id}">Edit</a>
      <button class="btn small danger" id="delWatch">Delete</button>
      <div class="sub">
        <span class="chips">${paramChips(watch)}</span>
        · ${itineraries.length} itineraries · checked ${esc(fmtAgo(watch.lastPolledAt))}
      </div>
    </div>
    <div class="toolbar">
      <select id="sortSel" title="Sort itineraries">
        <option value="price">Cheapest first</option>
        <option value="duration">Shortest first</option>
        <option value="date">Earliest sailing</option>
        <option value="title">A → Z</option>
      </select>
      <button class="btn small ghost" id="filterBtn">Filters</button>
      <div class="card filter-panel" id="filterPanel" hidden>
        <label>Sailing month</label>
        <div class="pickgroup" id="monthPicks">
          ${allMonths.map((m) => `<button type="button" class="pick" data-m="${esc(m)}">${esc(monthLabel(m))}</button>`).join('')}
        </div>
        <label>Max price (cheapest available cabin)</label>
        <input type="number" id="maxPrice" placeholder="e.g. 2500" min="0" step="100" style="max-width:10rem">
      </div>
    </div>
    <div class="itin-list" id="itinList"></div>
  `;
  renderList();

  document.getElementById('sortSel').onchange = (e) => { state.sort = e.target.value; renderList(); };
  document.getElementById('filterBtn').onclick = () => {
    state.panel = !state.panel;
    document.getElementById('filterPanel').hidden = !state.panel;
    document.getElementById('filterBtn').classList.toggle('ghost', !state.panel);
  };
  document.getElementById('monthPicks').addEventListener('click', (e) => {
    const btn = e.target.closest('.pick');
    if (!btn) return;
    const m = btn.dataset.m;
    if (state.months.has(m)) { state.months.delete(m); btn.classList.remove('on'); }
    else { state.months.add(m); btn.classList.add('on'); }
    renderList();
  });
  document.getElementById('maxPrice').oninput = (e) => {
    state.maxPrice = e.target.value ? Number(e.target.value) : null;
    renderList();
  };
  document.getElementById('pollWatch').onclick = async () => {
    try { await api('/poll', { method: 'POST', body: { watchId: watch.id } }); } catch { /* already running */ }
    refreshStatus();
  };
  document.getElementById('delWatch').onclick = async () => {
    if (!confirm(`Delete watch “${watch.name}”?`)) return;
    await api(`/watches/${watch.id}`, { method: 'DELETE' });
    location.hash = '#/';
  };
}

// Route map: numbered clickable dots along the port sequence.
function initItineraryMap(route, firstSailingId) {
  const el = document.getElementById('itinMap');
  if (!el || typeof L === 'undefined') return;
  const stops = route
    .map((name, i) => ({ name, i, coord: window.resolvePortCoord?.(name) }))
    .filter((s) => s.coord);
  if (stops.length < 2) { el.remove(); return; }
  const map = L.map(el, { scrollWheelZoom: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 12,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  // Curved legs: each leg is a quadratic arc bowed away from the centroid of
  // the route's other ports. Ports trace the coastline, so "away from the
  // other ports" reliably means "toward open water" on coastal itineraries.
  // Drawn immediately; replaced by a water-following route once SeaRouter
  // finishes pathfinding over the coastline mask (arcs remain the fallback).
  const legArc = (i) => {
    const a = stops[i].coord, b = stops[i + 1].coord;
    const scale = Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
    const ax = a[1] * scale, ay = a[0], bx = b[1] * scale, by = b[0];
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-9;
    let px = -dy / len, py = dx / len;
    const others = stops.filter((_, j) => j !== i && j !== i + 1);
    if (others.length) {
      const cx = others.reduce((s, o) => s + o.coord[1] * scale, 0) / others.length;
      const cy = others.reduce((s, o) => s + o.coord[0], 0) / others.length;
      if ((cx - (ax + bx) / 2) * px + (cy - (ay + by) / 2) * py > 0) { px = -px; py = -py; }
    }
    const k = 0.18;
    const qx = (ax + bx) / 2 + px * len * k;
    const qy = (ay + by) / 2 + py * len * k;
    const pts = [];
    for (let t = 0; t <= 20; t++) {
      const u = t / 20;
      const x = (1 - u) ** 2 * ax + 2 * (1 - u) * u * qx + u * u * bx;
      const y = (1 - u) ** 2 * ay + 2 * (1 - u) * u * qy + u * u * by;
      pts.push([y, x / scale]);
    }
    return pts;
  };
  const joinLegs = (legs) => legs.flatMap((pts, i) => (i ? pts.slice(1) : pts));
  const arcPts = joinLegs(stops.slice(0, -1).map((_, i) => legArc(i)));
  const line = L.polyline(arcPts, {
    color: '#0e7c86', weight: 2.5, dashArray: '6 6', opacity: 0.85,
  }).addTo(map);
  (async () => {
    if (!window.SeaRouter) return;
    const legs = await Promise.all(stops.slice(0, -1).map((s, i) =>
      window.SeaRouter.route(s.coord, stops[i + 1].coord).catch(() => null)));
    if (!legs.some(Boolean)) return;
    line.setLatLngs(joinLegs(legs.map((leg, i) => leg || legArc(i))));
  })();
  // Round trips start and end at the same pier — merge co-located stops into
  // one dot labeled with both sequence numbers.
  const byCoord = new Map();
  stops.forEach((s, seq) => {
    const key = s.coord.join(',');
    if (!byCoord.has(key)) byCoord.set(key, { coord: s.coord, name: s.name, seqs: [] });
    byCoord.get(key).seqs.push(seq + 1);
  });
  for (const { coord, name, seqs } of byCoord.values()) {
    const label = seqs.join('·');
    const marker = L.marker(coord, {
      icon: L.divIcon({
        className: 'port-dot-wrap',
        html: `<div class="port-dot ${label.length > 2 ? 'wide' : ''}">${label}</div>`,
        iconSize: [22, 22], iconAnchor: [11, 11],
      }),
    }).addTo(map);
    marker.bindPopup(
      `<strong>Stop ${seqs.join(' & ')}</strong> · ${name}` +
      (firstSailingId ? `<br><a href="#/sailing/${encodeURIComponent(firstSailingId)}">day-by-day plan →</a>` : '')
    );
  }
  map.fitBounds(L.latLngBounds(stops.map((s) => s.coord)), { padding: [28, 28] });
  const unmapped = route.filter((name) => !window.resolvePortCoord?.(name));
  if (unmapped.length) {
    el.insertAdjacentHTML('afterend',
      `<p class="hint">Not on the map (no coordinates yet): ${unmapped.map(esc).join(', ')}</p>`);
  }
}

async function viewItinerary(code) {
  const it = await api(`/itineraries/${encodeURIComponent(code)}`);
  document.title = `${it.title} — ItineraryWatch`;
  const changes = it.changes.filter((c) => !c.baseline);
  $app.innerHTML = `
    <div class="page-head">
      <h1>${esc(it.title)}</h1>
      <div class="sub">${esc(it.ship ?? '')} · ${it.durationDays} ${esc(it.durationUnit ?? 'day')}s · sails from ${esc(it.embPort ?? '?')}
        ${it.watches.length ? '· watched by ' + it.watches.map((w) => `<a href="#/watch/${w.id}">${esc(w.name)}</a>`).join(', ') : ''}
        · <a href="${esc(it.nclUrl)}" target="_blank" rel="noopener">view on ${esc(lineSite(it.line))} ↗</a></div>
    </div>
    ${itineraryCard(it, { expandable: false })}
    <div id="itinMap"></div>
    <h2 class="section-title">Change history</h2>
    ${changes.length
      ? `<div class="changes timeline">${changes.map((c) => changeRow({ ...c, itineraryCode: null }, { showItinerary: false })).join('')}</div>`
      : `<p class="hint">No changes since we started watching (${esc(fmtDate(it.firstSeen))}). Changes to the route, sailing list, prices, and availability will appear here.</p>`}
  `;
  const route = [it.embPort, ...(it.ports || []), it.disembPort]
    .filter(Boolean)
    .filter((p, i, arr) => p !== arr[i - 1]); // drop consecutive repeats
  const firstActive = it.sailings.find((s) => !s.removedAt);
  initItineraryMap(route, firstActive?.sailingId);
}

async function viewSailing(id) {
  const s = await api(`/sailings/${encodeURIComponent(id)}`);
  document.title = `${fmtDate(s.sailStart)} · ${s.itineraryTitle} — ItineraryWatch`;
  const changes = s.changes.filter((c) => !c.baseline);
  const priceChips = catColumns([{ pricing: s.pricing }]).map(([code, name]) => {
    const p = s.pricing?.[code];
    if (!p) return '';
    if (p.status === 'AVAILABLE') return `<span class="chip neutral">${esc(name)} ${fmtMoney(p.combinedPrice)}</span>`;
    if (p.status === 'SOLD_OUT') return `<span class="chip neutral dim">${esc(name)} sold out</span>`;
    return `<span class="chip neutral dim">${esc(name)} ${esc(p.statusText || '')}</span>`;
  }).join('');
  $app.innerHTML = `
    <div class="page-head">
      <h1>${starBtn(s.sailingId)} ${esc(fmtDate(s.sailStart))} – ${esc(fmtDate(s.sailEnd))}</h1>
      <div class="sub">
        <a href="#/itinerary/${esc(s.itineraryCode)}">${esc(s.itineraryTitle)}</a> · ${esc(s.ship ?? '')}
        ${s.removedAt ? ' · <strong>no longer listed</strong>' : ''}
        · <a href="${esc(s.nclUrl)}" target="_blank" rel="noopener">book on ${esc(s.lineLabel ?? 'the cruise line')} ↗</a>
      </div>
    </div>
    <div class="chips" style="margin-bottom:1rem">${priceChips}</div>
    ${renderPriceChart(s)}
    ${s.days.length ? `
      <div class="days">
        ${s.days.map((d) => `
          <div class="card day-card">
            <div class="day-num">
              <span class="n">Day ${d.day}</span>
              <span class="d">${esc(fmtDate(d.date))}</span>
            </div>
            ${d.image ? `<img src="${esc(d.image)}" alt="" loading="lazy">` : '<div class="noimg"></div>'}
            <div class="day-body">
              <h3>${esc(d.title ?? '')}</h3>
              <div class="chips">
                ${d.type === 'AT_SEA' ? '<span class="chip neutral">At sea</span>' : ''}
                ${d.type === 'SCENIC' ? '<span class="chip">Scenic cruising</span>' : ''}
                ${d.schedule ? `<span class="chip">${esc(d.schedule)}</span>` : ''}
                ${d.embark ? '<span class="chip neutral">Embark</span>' : ''}
                ${d.disembark ? '<span class="chip neutral">Disembark</span>' : ''}
                ${d.tender ? '<span class="chip neutral">Tender port</span>' : ''}
                ${d.overnight ? '<span class="chip neutral">Overnight</span>' : ''}
              </div>
              ${d.description ? `<p class="day-desc">${esc(d.description)}</p>` : ''}
            </div>
          </div>`).join('')}
      </div>`
      : `<p class="hint">Day-by-day plan not fetched yet — it's collected during polls. Hit “Poll now”.</p>`}
    <h2 class="section-title">Change history for this sailing</h2>
    ${changes.length
      ? `<div class="changes timeline">${changes.map((c) => changeRow(c, { showItinerary: false })).join('')}</div>`
      : `<p class="hint">No changes recorded for this sailing yet. Day mutations, price moves, and availability flips will appear here.</p>`}
  `;
  wireChartHover();
}

async function viewChanges() {
  const changes = await api('/changes?limit=200');
  document.title = 'Changes — ItineraryWatch';
  const lv = getLastVisit();
  const fresh = lv ? changes.filter((c) => c.detectedAt > lv) : [];
  const seen = lv ? changes.filter((c) => c.detectedAt <= lv) : changes;
  $app.innerHTML = `
    <div class="page-head"><h1>Changes</h1>
      <div class="sub">Everything that changed on watched searches, newest first. Baseline data from a watch's first check is not shown.</div>
    </div>
    ${changes.length
      ? `<div class="changes">
          ${fresh.map((c) => changeRow(c).replace('class="change"', 'class="change fresh"')).join('')}
          ${fresh.length && seen.length ? '<div class="seen-divider">— seen before your last visit —</div>' : ''}
          ${seen.map((c) => changeRow(c)).join('')}
        </div>`
      : '<div class="empty"><p>No changes detected yet. After the next polls, new sailings, price moves, and itinerary edits show up here.</p></div>'}
  `;
  markVisited(); // viewing the feed marks everything as seen
}

/* ---------- shortlist / compare ---------- */
let comparePerNight = false; // toggle: total vs per-night pricing

// Cruise lines name the same cabin tier differently (Inside / Interior /
// Insider…). The compare board aligns them on canonical tiers; each cell
// keeps the line's own label so nothing is misrepresented.
const CABIN_TIERS = [
  ['inside', 'Inside'],
  ['ocean', 'Ocean view'],
  ['balcony', 'Balcony'],
  ['premium', 'Premium balcony'],
  ['suite', 'Suite'],
  ['solo', 'Solo studio'],
  ['other', 'Other'],
];
const TIER_OF = {
  INSIDE: 'inside', INTERIOR: 'inside', INSIDER: 'inside',
  OCEANVIEW: 'ocean', OUTSIDE: 'ocean', SEA_VIEW: 'ocean',
  BALCONY: 'balcony', SEA_TERRACE: 'balcony', VERANDA: 'balcony',
  MINISUITE: 'premium', CONCIERGE: 'premium', AQUA: 'premium',
  HAVEN: 'suite', DELUXE: 'suite', SUITE: 'suite',
  ROCKSTAR_SUITES: 'suite', MEGA_ROCKSTAR: 'suite', MEGA_ROCKSTAR_SUITES: 'suite',
  STUDIO: 'solo',
};
const tierOf = (code) => (code === 'FARE' ? null : TIER_OF[code] ?? 'other');

async function viewShortlist() {
  document.title = 'Shortlist — ItineraryWatch';
  const ids = shortlist.get();
  if (!ids.length) {
    $app.innerHTML = `<div class="empty"><div class="big">☆</div>
      <p>Nothing shortlisted yet. Tap the star next to any sailing date to pin it here and compare across cruise lines.</p></div>`;
    return;
  }
  const sailings = (await Promise.all(ids.map((id) => api(`/sailings/${encodeURIComponent(id)}`).catch(() => null))))
    .filter(Boolean);
  const nights = (s) => {
    const n = Math.round((new Date(s.sailEnd) - new Date(s.sailStart)) / 86400000);
    return n > 0 ? n : null;
  };
  const price = (s, v) => {
    if (v == null) return '—';
    const n = nights(s);
    return comparePerNight && n ? `${fmtMoney(v / n)}<span class="hint">/nt</span>` : fmtMoney(v);
  };
  const minAvail = (s) => {
    const prices = Object.values(s.pricing || {})
      .filter((p) => p.status === 'AVAILABLE' && p.combinedPrice != null).map((p) => p.combinedPrice);
    return prices.length ? Math.min(...prices) : null;
  };
  const tiersPresent = CABIN_TIERS.filter(([tier]) =>
    sailings.some((s) => Object.keys(s.pricing || {}).some((code) => tierOf(code) === tier)));
  const bestFrom = Math.min(...sailings.map((s) => {
    const m = minAvail(s);
    const n = nights(s);
    return m == null ? Infinity : (comparePerNight && n ? m / n : m);
  }));
  const row = (label, cell) => `<tr><td class="rowhead">${esc(label)}</td>${sailings.map(cell).join('')}</tr>`;

  $app.innerHTML = `
    <div class="page-head">
      <h1>Shortlist</h1>
      <div class="seg">
        <button class="segbtn ${comparePerNight ? '' : 'on'}" id="totBtn">Total</button>
        <button class="segbtn ${comparePerNight ? 'on' : ''}" id="pnBtn">Per night</button>
      </div>
      <div class="sub">Side-by-side across cruise lines. Prices are per person; “per night” divides by voyage length for a fair cross-line comparison.</div>
    </div>
    <div class="card compare-wrap"><table class="compare">
      <thead><tr><th></th>${sailings.map((s) => `
        <th>${starBtn(s.sailingId)} <a href="#/sailing/${esc(s.sailingId)}">${esc(fmtDate(s.sailStart))}</a><br>
          <span class="hint">${lineIcon(s.line)}${esc(s.itineraryTitle)}</span></th>`).join('')}
      </tr></thead>
      <tbody>
        ${row('Ship', (s) => `<td>${esc(s.ship ?? '—')}</td>`)}
        ${row('Dates', (s) => `<td>${esc(fmtDate(s.sailStart))} – ${esc(fmtDate(s.sailEnd))}</td>`)}
        ${row('Nights', (s) => `<td>${nights(s) ?? '—'}</td>`)}
        ${row('Route', (s) => `<td>${s.days?.length ? esc(s.days.filter((d) => d.type === 'PORT').length + ' ports') : '—'}</td>`)}
        ${row('From', (s) => {
          const m = minAvail(s);
          const n = nights(s);
          const norm = m == null ? null : (comparePerNight && n ? m / n : m);
          return `<td class="${norm != null && norm === bestFrom ? 'best' : ''}">${price(s, m)}</td>`;
        })}
        ${tiersPresent.map(([tier, label]) => row(label, (s) => {
          const entries = Object.entries(s.pricing || {}).filter(([code]) => tierOf(code) === tier);
          if (!entries.length) return '<td>—</td>';
          const avail = entries.filter(([, p]) => p.status === 'AVAILABLE');
          if (!avail.length) return `<td class="soldout">${esc(entries[0][1].statusText || 'Sold out')}</td>`;
          const priced = avail.filter(([, p]) => p.combinedPrice != null)
            .sort((a, b) => a[1].combinedPrice - b[1].combinedPrice);
          const [, best] = priced[0] ?? avail[0];
          return `<td title="${esc(avail.map(([, p]) => p.title).join(', '))}">
            ${best.combinedPrice != null ? price(s, best.combinedPrice) : '✓'}
            <span class="hint">${esc(best.title)}</span></td>`;
        })).join('')}
      </tbody>
    </table></div>
  `;
  document.getElementById('totBtn').onclick = () => { comparePerNight = false; render(); };
  document.getElementById('pnBtn').onclick = () => { comparePerNight = true; render(); };
}

/* ---------- calendar ---------- */
let calMonth = null; // 'YYYY-MM' currently shown

async function viewCalendar() {
  document.title = 'Calendar — ItineraryWatch';
  const watches = await api('/watches');
  const results = await Promise.all(watches.map((w) => api(`/watches/${w.id}/results`).catch(() => null)));
  const sailings = [];
  for (const r of results.filter(Boolean)) {
    for (const it of r.itineraries) {
      for (const s of it.sailings) {
        if (s.removedAt || !s.sailStart) continue;
        const prices = Object.values(s.pricing || {})
          .filter((p) => p.status === 'AVAILABLE' && p.combinedPrice != null).map((p) => p.combinedPrice);
        sailings.push({
          sailingId: s.sailingId,
          start: String(s.sailStart).slice(0, 10),
          end: String(s.sailEnd ?? s.sailStart).slice(0, 10),
          title: it.title,
          line: it.line,
          from: prices.length ? Math.min(...prices) : null,
        });
      }
    }
  }
  // A sailing appears in every month its band touches.
  const months = [...new Set(sailings.flatMap((s) => {
    const out = [];
    const d = new Date(s.start.slice(0, 7) + '-01T00:00:00');
    while (d.toISOString().slice(0, 7) <= s.end.slice(0, 7)) {
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      d.setMonth(d.getMonth() + 1);
    }
    return out;
  }))].sort();
  if (!months.length) {
    $app.innerHTML = '<div class="empty"><p>No upcoming sailings on your watches yet.</p></div>';
    return;
  }
  const thisMonth = new Date().toISOString().slice(0, 7);
  if (!calMonth || !months.includes(calMonth)) calMonth = months.find((m) => m >= thisMonth) ?? months[0];
  const idx = months.indexOf(calMonth);
  const [Y, M] = calMonth.split('-').map(Number);
  const daysIn = new Date(Y, M, 0).getDate();
  const today = new Date().toISOString().slice(0, 10);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Build week rows; each sailing renders as a band segment per week it
  // touches, stacked into the first free lane. Squared edges mark a voyage
  // continuing beyond the week (or month) boundary.
  const weeks = [];
  const cursor = new Date(Y, M - 1, 1);
  cursor.setDate(cursor.getDate() - cursor.getDay()); // back to Sunday
  while (cursor <= new Date(Y, M - 1, daysIn)) {
    const days = [];
    for (let i = 0; i < 7; i++) {
      days.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(days);
  }
  const monthSailings = sailings
    .filter((s) => s.start <= iso(weeks[weeks.length - 1][6]) && s.end >= iso(weeks[0][0]))
    .sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));

  const weekHtml = weeks.map((days) => {
    const wStart = iso(days[0]);
    const wEnd = iso(days[6]);
    const dayCells = days.map((d, i) => {
      const dIso = iso(d);
      const out = d.getMonth() !== M - 1;
      return `<div class="cal-day ${out ? 'out' : ''}" style="grid-column:${i + 1}">
        <span class="d ${dIso === today ? 'today' : ''}">${d.getDate()}</span></div>`;
    }).join('');
    const laneEnds = []; // per lane, the last occupied column
    const bands = monthSailings
      .filter((s) => s.start <= wEnd && s.end >= wStart)
      .map((s) => {
        const c0 = s.start < wStart ? 0 : days.findIndex((d) => iso(d) === s.start);
        const c1 = s.end > wEnd ? 6 : days.findIndex((d) => iso(d) === s.end);
        let lane = laneEnds.findIndex((endCol) => endCol < c0);
        if (lane === -1) { lane = laneEnds.length; laneEnds.push(c1); } else laneEnds[lane] = c1;
        const contL = s.start < wStart;
        const contR = s.end > wEnd;
        return `<a class="cal-band l-${esc(s.line)} ${contL ? 'cont-l' : ''} ${contR ? 'cont-r' : ''}"
          style="grid-column:${c0 + 1}/${c1 + 2};grid-row:${lane + 2}"
          href="#/sailing/${esc(s.sailingId)}" title="${esc(s.title)} · ${esc(fmtDate(s.start))} – ${esc(fmtDate(s.end))}">
          ${contL ? '…' : ''}${s.from != null ? fmtMoney(s.from) + ' ' : ''}${esc(s.title)}</a>`;
      }).join('');
    return `<div class="cal-week">${dayCells}${bands}</div>`;
  }).join('');

  const monthName = new Date(Y, M - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  $app.innerHTML = `
    <div class="page-head"><h1>Calendar</h1>
      <div class="sub">Every watched sailing, across all cruise lines — bands span the full voyage. Tap one for its day-by-day plan.</div>
    </div>
    <div class="cal-head">
      <button class="btn small ghost" id="calPrev" ${idx <= 0 ? 'disabled' : ''}>← ${idx > 0 ? esc(months[idx - 1]) : ''}</button>
      <h2>${esc(monthName)}</h2>
      <button class="btn small ghost" id="calNext" ${idx >= months.length - 1 ? 'disabled' : ''}>${idx < months.length - 1 ? esc(months[idx + 1]) : ''} →</button>
    </div>
    <div class="cal-sheet">
      <div class="cal-dows">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="cal-dow">${d}</div>`).join('')}</div>
      ${weekHtml}
    </div>
  `;
  document.getElementById('calPrev').onclick = () => { calMonth = months[idx - 1]; render(); };
  document.getElementById('calNext').onclick = () => { calMonth = months[idx + 1]; render(); };
}

/* ---------- watch editor ---------- */
const EDITOR_LINES = [['ncl', 'Norwegian'], ['celebrity', 'Celebrity'], ['viking', 'Viking'], ['virgin', 'Virgin Voyages']];
const LINE_HOSTS = { 'ncl.com': 'ncl', 'celebritycruises.com': 'celebrity', 'vikingcruises.com': 'viking', 'virginvoyages.com': 'virgin' };
const lineForUrl = (v) => {
  try {
    const h = new URL(v).hostname.replace(/^www\./, '');
    return LINE_HOSTS[h] ?? Object.entries(LINE_HOSTS).find(([host]) => h.endsWith('.' + host))?.[1] ?? null;
  } catch { return null; }
};
const lastDayOfMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
};

// Per-line: picks (dim → Set of codes) → URL, and URL → picks.
const URL_BUILDERS = {
  ncl(picks) {
    const sp = new URLSearchParams();
    for (const dim of ['destinations', 'durations', 'dates', 'embPorts', 'ships']) {
      if (picks[dim]?.size) sp.set(dim, [...picks[dim]].join(','));
    }
    return sp.toString() ? `https://www.ncl.com/vacations?${sp}` : '';
  },
  celebrity(picks) {
    const tokens = [];
    if (picks.visiting?.size) tokens.push(`visiting:${[...picks.visiting].join(',')}`);
    if (picks.startDate?.size) {
      const months = [...picks.startDate].sort();
      tokens.push(`startDate:${months[0]}-01~${lastDayOfMonth(months[months.length - 1])}`);
    }
    if (picks.nights?.size) tokens.push(`nights:${[...picks.nights].join(',')}`);
    if (picks.ship?.size) tokens.push(`ship:${[...picks.ship].join(',')}`);
    if (!tokens.length) return '';
    const sp = new URLSearchParams({ country: 'USA', search: tokens.join('|') });
    return `https://www.celebritycruises.com/cruises?${sp}`;
  },
  viking(picks) {
    const section = picks.section?.size ? [...picks.section][0] : 'oceans';
    return `https://www.vikingcruises.com/${section}/search-cruises/index.html`;
  },
  virgin(picks) {
    const sp = new URLSearchParams();
    if (picks.selectedRegions?.size) sp.set('selectedRegions', [...picks.selectedRegions].join(','));
    if (picks.selectedPorts?.size) sp.set('selectedPorts', [...picks.selectedPorts].join(','));
    if (![...sp.keys()].length) return '';
    sp.set('currencyCode', 'USD');
    return `https://www.virginvoyages.com/book/voyage-planner/find-a-voyage?${sp}`;
  },
};

const URL_PARSERS = {
  ncl(u, picks) {
    for (const dim of ['destinations', 'durations', 'dates', 'embPorts', 'ships']) {
      const val = u.searchParams.get(dim);
      picks[dim] = new Set(val ? val.split(',') : []);
    }
  },
  celebrity(u, picks) {
    for (const dim of ['visiting', 'startDate', 'nights', 'ship']) picks[dim] = new Set();
    for (const token of (u.searchParams.get('search') ?? '').split('|')) {
      const [k, v = ''] = token.split(':');
      if (k === 'visiting' || k === 'nights' || k === 'ship') picks[k] = new Set(v.split(',').filter(Boolean));
      if (k === 'startDate') {
        const [a, b] = v.split('~');
        if (a) {
          const end = (b ?? a).slice(0, 7);
          for (let d = new Date(a.slice(0, 7) + '-01T00:00:00'); d.toISOString().slice(0, 7) <= end; d.setMonth(d.getMonth() + 1)) {
            picks.startDate.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
          }
        }
      }
    }
  },
  viking(u, picks) {
    const seg = u.pathname.split('/').filter(Boolean)[0];
    picks.section = new Set(['oceans', 'rivers', 'expeditions'].includes(seg) ? [seg] : []);
  },
  virgin(u, picks) {
    for (const dim of ['selectedRegions', 'selectedPorts']) {
      const val = u.searchParams.get(dim);
      picks[dim] = new Set(val ? val.split(',') : []);
    }
  },
};

async function viewEditor(editId = null) {
  document.title = (editId ? 'Edit watch' : 'New watch') + ' — ItineraryWatch';
  let existing = null;
  if (editId) {
    const all = await api('/watches');
    existing = all.find((w) => w.id === Number(editId));
  }
  let currentLine = existing?.line ?? 'ncl';
  let picks = {};
  const optionsCache = {};

  $app.innerHTML = `
    <div class="page-head"><h1>${existing ? 'Edit watch' : 'New watch'}</h1></div>
    <div class="card editor">
      <label>Cruise line</label>
      <div class="seg" id="lineTabs">
        ${EDITOR_LINES.map(([l, name]) => `
          <button type="button" class="segbtn" data-line="${l}">${lineIcon(l)} ${esc(name)}</button>`).join('')}
      </div>
      <label>Name (optional)</label>
      <input type="text" id="wName" placeholder="e.g. Alaska next summer" value="${esc(existing?.name ?? '')}">
      <label>Watch URL <span class="hint-inline">— builds live from the pickers, or paste a search URL from the cruise line's site</span></label>
      <div class="url-row">
        <input type="text" id="wUrl" placeholder="Pick filters below, or paste a search URL…" inputmode="url" value="${esc(existing?.url ?? '')}">
        <a id="wUrlOpen" class="btn small ghost" target="_blank" rel="noopener" hidden>Open ↗</a>
      </div>
      <div id="pickers"><p class="hint">Loading filter options…</p></div>
      <div class="editor-actions">
        <button class="btn" id="wSave">${existing ? 'Save changes' : 'Create watch'}</button>
        <a class="btn ghost" href="${existing ? '#/watch/' + existing.id : '#/'}">Cancel</a>
      </div>
      <div class="error-box" id="wError"></div>
    </div>`;

  const $url = document.getElementById('wUrl');
  const $open = document.getElementById('wUrlOpen');
  const $pickers = document.getElementById('pickers');

  const refreshOpen = () => {
    const v = $url.value.trim();
    $open.hidden = !v;
    if (v) $open.href = v;
  };
  const refreshTabs = () => {
    document.querySelectorAll('.segbtn').forEach((b) => b.classList.toggle('on', b.dataset.line === currentLine));
  };
  const applyPickClasses = () => {
    $pickers.querySelectorAll('.pickgroup').forEach((g) => {
      g.querySelectorAll('.pick').forEach((btn) =>
        btn.classList.toggle('on', picks[g.dataset.dim]?.has(btn.dataset.code) ?? false));
    });
  };
  const syncUrlFromPicks = () => {
    $url.value = URL_BUILDERS[currentLine](picks);
    refreshOpen();
  };
  const parseUrlIntoPicks = () => {
    let u;
    try { u = new URL($url.value.trim()); } catch { return; }
    if (lineForUrl($url.value.trim()) !== currentLine) return;
    picks = {};
    URL_PARSERS[currentLine](u, picks);
    // Some sites accept prefix variants of their own codes (e.g. Celebrity's
    // visiting:CARI vs option code CARIB) — snap to the canonical option code.
    const dims = optionsCache[currentLine];
    if (dims) {
      for (const [dim, set] of Object.entries(picks)) {
        const codes = (dims[dim]?.options ?? []).map((o) => String(o.code));
        picks[dim] = new Set([...set].map((c) => {
          if (codes.includes(c)) return c;
          const hits = codes.filter((k) => k.startsWith(c) || c.startsWith(k));
          return hits.length === 1 ? hits[0] : c;
        }));
      }
    }
    applyPickClasses();
  };

  async function renderPickers() {
    $pickers.innerHTML = '<p class="hint">Loading filter options…</p>';
    try {
      if (!optionsCache[currentLine]) optionsCache[currentLine] = await api(`/editor-options/${currentLine}`);
      const dims = optionsCache[currentLine];
      const keys = Object.keys(dims);
      $pickers.innerHTML = keys.length
        ? keys.map((k) => `
            <label>${esc(dims[k].title || k)}</label>
            <div class="pickgroup" data-dim="${esc(k)}" ${dims[k].single ? 'data-single="1"' : ''}>
              ${dims[k].options.map((o) => `
                <button type="button" class="pick" data-code="${esc(o.code)}">${esc(o.title)}</button>`).join('')}
            </div>`).join('')
        : '<p class="hint">No pickers for this line — paste a URL above.</p>';
      applyPickClasses();
    } catch (err) {
      $pickers.innerHTML = `<p class="hint">Couldn't load filter options (${esc(err.message)}). You can still paste a URL above.</p>`;
    }
  }

  async function selectLine(line, { keepUrl = false } = {}) {
    currentLine = line;
    refreshTabs();
    if (!keepUrl) {
      picks = {};
      $url.value = '';
      refreshOpen();
    }
    await renderPickers();
    if (keepUrl) parseUrlIntoPicks();
  }

  document.getElementById('lineTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.segbtn');
    if (btn && btn.dataset.line !== currentLine) selectLine(btn.dataset.line);
  });

  $pickers.addEventListener('click', (e) => {
    const btn = e.target.closest('.pick');
    if (!btn) return;
    const group = btn.closest('.pickgroup');
    const dim = group.dataset.dim;
    picks[dim] ??= new Set();
    if (picks[dim].has(btn.dataset.code)) {
      picks[dim].delete(btn.dataset.code);
    } else {
      if (group.dataset.single) picks[dim].clear();
      picks[dim].add(btn.dataset.code);
    }
    applyPickClasses();
    syncUrlFromPicks();
  });

  $url.addEventListener('input', async () => {
    refreshOpen();
    const line = lineForUrl($url.value.trim());
    if (line && line !== currentLine) await selectLine(line, { keepUrl: true });
    else parseUrlIntoPicks();
  });

  refreshTabs();
  refreshOpen();
  await renderPickers();
  parseUrlIntoPicks();

  document.getElementById('wSave').onclick = async () => {
    const name = document.getElementById('wName').value.trim();
    const url = $url.value.trim();
    const $err = document.getElementById('wError');
    $err.textContent = '';
    if (!url) { $err.textContent = 'Pick some filters or paste a search URL first.'; return; }
    try {
      const w = existing
        ? await api(`/watches/${existing.id}`, { method: 'PUT', body: { name, url } })
        : await api('/watches', { method: 'POST', body: { name, url } });
      location.hash = `#/watch/${w.id}`;
      refreshStatus();
    } catch (err) {
      $err.textContent = err.message;
    }
  };
}

/* ---------- router ---------- */
async function render() {
  const hash = location.hash || '#/';
  const [, route, arg] = hash.match(/^#\/([^/]*)\/?(.*)$/) || [];
  const navRoutes = ['calendar', 'shortlist', 'changes'];
  document.querySelector('[data-nav="watches"]').classList.toggle('active', !navRoutes.includes(route));
  for (const r of navRoutes) {
    document.querySelector(`[data-nav="${r}"]`).classList.toggle('active', route === r);
  }
  try {
    if (!route) await viewHome();
    else if (route === 'new') await viewEditor();
    else if (route === 'edit') await viewEditor(arg);
    else if (route === 'watch') await viewWatch(arg);
    else if (route === 'itinerary') await viewItinerary(decodeURIComponent(arg));
    else if (route === 'sailing') await viewSailing(decodeURIComponent(arg));
    else if (route === 'changes') await viewChanges();
    else if (route === 'shortlist') await viewShortlist();
    else if (route === 'calendar') await viewCalendar();
    else await viewHome();
  } catch (err) {
    $app.innerHTML = `<div class="empty"><p>⚠ ${esc(err.message)}</p><p><a href="#/">Back to watches</a></p></div>`;
  }
}

window.addEventListener('hashchange', render);
render();
refreshStatus();
