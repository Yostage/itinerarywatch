// The only NCL-specific module. Unofficial JSON endpoints behind ncl.com's
// search UI — they require nothing but a browser User-Agent, and are polled
// slowly and sequentially so traffic looks like light browsing.
const BASE = 'https://www.ncl.com';
const UA = process.env.NCL_USER_AGENT
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const PACE_MS = 700;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequestAt = 0;

async function getJson(url, attempt = 0) {
  const wait = lastRequestAt + PACE_MS + Math.random() * 400 - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`NCL returned HTTP ${res.status} for ${url}`);
    return await res.json();
  } catch (err) {
    if (attempt < 1) {
      await sleep(2500);
      return getJson(url, attempt + 1);
    }
    throw err;
  }
}

// Query params understood by the search endpoint; same names ncl.com/vacations
// uses in its own URLs, so a pasted browser URL maps 1:1.
export const SEARCH_PARAM_KEYS = [
  'destinations', 'dates', 'durations', 'embPorts', 'ports', 'ships',
  'price', 'query', 'guests', 'stateroomTypes', 'itineraryCodes',
  'sailingIds', 'offers', 'coupons', 'packageIds', 'bundles', 'sort',
];

export function paramsFromUrl(urlStr) {
  const u = new URL(urlStr);
  if (!/(^|\.)ncl\.com$/.test(u.hostname)) throw new Error('Not an ncl.com URL');
  const params = {};
  for (const key of SEARCH_PARAM_KEYS) {
    const vals = u.searchParams.getAll(key);
    if (vals.length) params[key] = vals.join(',');
  }
  return params;
}

export async function search(params, { limit = 20, offset = 0 } = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).length) sp.set(k, String(v));
  }
  sp.set('filterConfig', 'search-filters-configuration');
  sp.set('limit', String(limit));
  sp.set('offset', String(offset));
  return getJson(`${BASE}/api/v2/vacations/search?${sp}`);
}

export async function searchAll(params) {
  const first = await search(params, { limit: 20, offset: 0 });
  const itineraries = [...(first.itineraries || [])];
  const total = first.total ?? itineraries.length;
  while (itineraries.length < total) {
    const page = await search(params, { limit: 20, offset: itineraries.length });
    if (!page.itineraries?.length) break;
    itineraries.push(...page.itineraries);
  }
  return { itineraries, total, filters: first.filters };
}

export async function sailings(itineraryCode, guests = 2) {
  return getJson(
    `${BASE}/api/vacation-builder/v2/itinerary/${encodeURIComponent(itineraryCode)}/sailings?numberOfGuests=${guests}`
  );
}

export function itineraryUrl(code) {
  return `${BASE}/vacation-builder?itineraryCode=${encodeURIComponent(code)}`;
}

export function imageUrl(src) {
  if (!src) return null;
  return src.startsWith('http') ? src : BASE + src;
}
