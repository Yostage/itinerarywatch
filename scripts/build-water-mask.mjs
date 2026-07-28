/* Rasterize Natural Earth land polygons into a global land/water bitmask
   consumed by public/searoute.js for drawing sea routes on itinerary maps.

   Usage: node scripts/build-water-mask.mjs <land.geojson> [more.geojson...]
   Output: public/water-mask.bin — 12-byte header (magic, width, height as
   uint32 LE) then row-major bits, MSB first, 1 = land. Cell (col,row) covers
   lon [-180 + col*res, ...), lat (90 - row*res, ...] with res = 360/width. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const W = 7200, H = 3600, RES = 360 / W;
const MAGIC = 0x574d4b31; // "WMK1"

const mask = new Uint8Array((W * H) / 8);
const setLand = (col, row) => { mask[(row * W + col) >> 3] |= 0x80 >> (col & 7); };

const rowLat = (row) => 90 - (row + 0.5) * RES; // cell-center latitude
const clampRow = (r) => Math.max(0, Math.min(H - 1, r));

// Even-odd scanline fill of one polygon (outer ring + holes) into the mask.
function rasterizePolygon(rings) {
  let minLat = 90, maxLat = -90;
  for (const ring of rings) for (const [, lat] of ring) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const rowTop = clampRow(Math.floor((90 - maxLat) / RES));
  const rowBot = clampRow(Math.ceil((90 - minLat) / RES));
  const crossings = new Map(); // row -> [lon, lon, ...]
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [lon1, lat1] = ring[i], [lon2, lat2] = ring[i + 1];
      if (lat1 === lat2) continue;
      const lo = Math.min(lat1, lat2), hi = Math.max(lat1, lat2);
      // rows whose center latitude falls in [lo, hi)
      const rA = clampRow(Math.floor((90 - hi) / RES) - 1);
      const rB = clampRow(Math.ceil((90 - lo) / RES) + 1);
      for (let r = Math.max(rA, rowTop); r <= Math.min(rB, rowBot); r++) {
        const lat = rowLat(r);
        if (lat < lo || lat >= hi) continue;
        const t = (lat - lat1) / (lat2 - lat1);
        const lon = lon1 + t * (lon2 - lon1);
        let xs = crossings.get(r);
        if (!xs) crossings.set(r, xs = []);
        xs.push(lon);
      }
    }
  }
  for (const [r, xs] of crossings) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      // fill cells whose center longitude lies in [xs[k], xs[k+1])
      const c0 = Math.max(0, Math.ceil((xs[k] + 180) / RES - 0.5));
      const c1 = Math.min(W - 1, Math.floor((xs[k + 1] + 180) / RES - 0.5));
      for (let c = c0; c <= c1; c++) setLand(c, r);
    }
  }
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node scripts/build-water-mask.mjs <land.geojson> [...]');
  process.exit(1);
}
let polys = 0;
for (const file of files) {
  const gj = JSON.parse(readFileSync(file, 'utf8'));
  for (const f of gj.features) {
    const g = f.geometry;
    if (!g) continue;
    const list = g.type === 'Polygon' ? [g.coordinates]
      : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const rings of list) { rasterizePolygon(rings); polys++; }
  }
  console.log(`${path.basename(file)}: done (${polys} polygons total)`);
}

const popcount = new Uint8Array(256);
for (let i = 0; i < 256; i++) popcount[i] = (i & 1) + popcount[i >> 1];
let landCells = 0;
for (const b of mask) landCells += popcount[b];
console.log(`land fraction ≈ ${(landCells / (W * H) * 100).toFixed(1)}%`);

const header = Buffer.alloc(12);
header.writeUInt32LE(MAGIC, 0);
header.writeUInt32LE(W, 4);
header.writeUInt32LE(H, 8);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'water-mask.bin');
writeFileSync(out, Buffer.concat([header, Buffer.from(mask)]));
console.log(`wrote ${out} (${(12 + mask.length) / 1e6} MB)`);
