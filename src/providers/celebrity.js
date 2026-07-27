// Celebrity Cruises provider. celebritycruises.com runs on Royal Caribbean
// Group's shared GraphQL backend; the `brand: C` header selects Celebrity
// (without it the same endpoint answers for Royal Caribbean ships).
import { postJson } from '../http.js';

const BASE = 'https://www.celebritycruises.com';
const GRAPH = `${BASE}/cruises/graph`;
const HEADERS = { brand: 'C' };

export const line = 'celebrity';
export const label = 'Celebrity';

export function matchesUrl(u) {
  return /(^|\.)celebritycruises\.com$/.test(u.hostname);
}

// A pasted /cruises URL carries the whole search in the `search` param, e.g.
// search=nights:9~11,gte12|ship:AT|startDate:2028-01-01~2028-01-31|visiting:CARI
// That string is passed verbatim as the GraphQL `filters` variable.
export function paramsFromUrl(u) {
  const params = {};
  const search = u.searchParams.get('search');
  if (search) params.filters = search;
  const country = u.searchParams.get('country');
  if (country) params.country = country;
  return params;
}

// Ship and destination codes harvested from the live graph API (2026-07).
const SHIPS = {
  AT: 'Celebrity Ascent', AX: 'Celebrity Apex', BY: 'Celebrity Beyond',
  CS: 'Celebrity Constellation', EC: 'Celebrity Eclipse', EG: 'Celebrity Edge',
  EQ: 'Celebrity Equinox', FL: 'Celebrity Flora', IN: 'Celebrity Infinity',
  ML: 'Celebrity Millennium', RB: 'Celebrity Boundless', RC: 'Celebrity Compass',
  RF: 'Celebrity Reflection', RR: 'Celebrity Roamer', RS: 'Celebrity Seeker',
  RW: 'Celebrity Wanderer', SI: 'Celebrity Silhouette', SL: 'Celebrity Solstice',
  SM: 'Celebrity Summit', XC: 'Celebrity Xcel',
};
const DESTS = {
  ALCAN: 'Alaska', ATLCO: 'Canada', AUSTL: 'Australia & New Zealand',
  BAHAM: 'Bahamas', BERMU: 'Bermuda', CARIB: 'Caribbean', EUROP: 'Europe',
  'FAR.E': 'Asia', GALAP: 'Galapagos', HAWAI: 'Hawaii', ISLAN: 'Repositioning',
  PACIF: 'Pacific Coastal', SAMER: 'South America', 'T.ATL': 'Transatlantic',
  'T.PAN': 'Panama Canal', TPACI: 'Transpacific',
};
const destName = (c) => {
  if (DESTS[c]) return DESTS[c];
  const hit = Object.keys(DESTS).find((k) => k.startsWith(c) || c.startsWith(k));
  return hit ? DESTS[hit] : c;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDateRange = (v) => {
  const [a, b] = v.split('~');
  const [ay, am, ad] = (a ?? '').split('-').map(Number);
  const [by, bm, bd] = (b ?? a ?? '').split('-').map(Number);
  if (!ay) return v;
  if (ay === by && am === bm) return `${MONTHS[am - 1]} ${ay}`;
  if (ay === by) return `${MONTHS[am - 1]} ${ad} – ${MONTHS[bm - 1]} ${bd}, ${ay}`;
  return `${MONTHS[am - 1]} ${ay} – ${MONTHS[bm - 1]} ${by}`;
};

const prettyToken = (t) => {
  const [k, v = ''] = t.split(':');
  const list = v.split(',').filter(Boolean);
  switch (k) {
    case 'nights':
      return list
        .map((x) => x.replace(/^gte(\d+)$/, '$1+').replace(/^lte(\d+)$/, '≤$1').replace('~', '–'))
        .join(' & ') + ' nights';
    case 'ship':
      return list.map((c) => SHIPS[c] ?? `ship ${c}`).join(', ');
    case 'startDate':
      return fmtDateRange(v);
    case 'visiting':
      return list.map(destName).join(', ');
    case 'departurePort':
      return 'from ' + list.join(', ');
    default:
      return v.replaceAll('~', '–').replaceAll(',', ', ');
  }
};

// Display order: where → when → how long → which ship.
const TOKEN_ORDER = ['visiting', 'departurePort', 'startDate', 'nights', 'ship'];
const sortTokens = (tokens) => [...tokens].sort((a, b) => {
  const ia = TOKEN_ORDER.indexOf(a.split(':')[0]);
  const ib = TOKEN_ORDER.indexOf(b.split(':')[0]);
  return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
});

export function chips(params) {
  return sortTokens((params.filters || '').split('|').filter(Boolean)).map(prettyToken);
}

export function defaultName(params) {
  const c = chips(params);
  return c.length ? c.join(' · ') : 'All Celebrity cruises';
}

export function searchUrl(params) {
  const sp = new URLSearchParams();
  if (params.country) sp.set('country', params.country);
  if (params.filters) sp.set('search', params.filters);
  return `${BASE}/cruises?${sp}`;
}

// Static editor pickers built from the harvested code maps. Codes are the
// exact tokens the `search`/filters string uses.
export function editorOptions() {
  const months = [];
  const now = new Date();
  for (let i = 0; i < 30; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    months.push({
      code: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      title: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
    });
  }
  return {
    visiting: { title: 'Destination', options: Object.entries(DESTS).map(([code, title]) => ({ code, title })) },
    startDate: { title: 'Sailing month', options: months },
    nights: {
      title: 'Nights',
      options: [
        { code: '2~5', title: '2–5' }, { code: '6~8', title: '6–8' },
        { code: '9~11', title: '9–11' }, { code: 'gte12', title: '12+' },
      ],
    },
    ship: { title: 'Ship', options: Object.entries(SHIPS).map(([code, title]) => ({ code, title })) },
  };
}

export function itineraryUrl(row) {
  try {
    const link = JSON.parse(row.raw_json ?? 'null')?.productViewLink;
    if (link) return `${BASE}/${link.replace(/^\//, '')}`;
  } catch { /* fall through */ }
  return `${BASE}/cruises`;
}

const QUERY = `query ($filters: String, $pagination: CruiseSearchPagination) {
  cruiseSearch(filters: $filters, pagination: $pagination) {
    results { total cruises {
      id
      productViewLink
      masterSailing { itinerary { code name totalNights ship { code name } departurePort { code name }
        days { number type ports { activity arrivalTime departureTime port { code name } } } } }
      sailings { id startDate endDate bookingLink taxesAndFees { value } taxesAndFeesIncluded
        stateroomClassPricing { price { value } stateroomClass { id content { code } } } }
    } }
  } }`;

const CLASS_TITLES = {
  INTERIOR: 'Interior',
  OUTSIDE: 'Ocean View',
  BALCONY: 'Veranda',
  CONCIERGE: 'Concierge',
  AQUA: 'AquaClass',
  DELUXE: 'Suite',
};

const fmtTime = (t) => {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${ampm}`;
};

function daySchedule(port) {
  const arr = fmtTime(port.arrivalTime);
  const dep = fmtTime(port.departureTime);
  if (arr && dep) return `${arr} - ${dep}`;
  return arr || dep || null;
}

// Celebrity publishes one day plan per cruise; days carry no calendar dates,
// so dates are derived per sailing from its start date.
function normalizeDay(d) {
  const p = (d.ports || [])[0] || {};
  const isSea = d.type === 'CRUISING' || p.activity === 'CRUISING';
  return {
    day: d.number,
    type: isSea ? 'AT_SEA' : 'PORT',
    title: isSea ? 'At Sea' : (p.port?.name ?? null),
    portCode: isSea ? null : (p.port?.code ?? null),
    schedule: isSea ? null : daySchedule(p),
    tender: p.activity === 'TENDERED',
    overnight: false,
  };
}

function displayDay(d, sailStartIso) {
  const p = (d.ports || [])[0] || {};
  let date = null;
  if (sailStartIso) {
    const dt = new Date(sailStartIso + 'T00:00:00');
    dt.setDate(dt.getDate() + (d.number - 1));
    date = dt.toISOString().slice(0, 10);
  }
  return {
    ...normalizeDay(d),
    date,
    embark: p.activity === 'EMBARK',
    disembark: p.activity === 'DEBARK',
    description: '',
    image: null,
  };
}

function normalizePricing(stateroomClassPricing) {
  const out = {};
  for (const p of stateroomClassPricing || []) {
    const id = p.stateroomClass?.id;
    if (!id) continue;
    out[id] = {
      title: CLASS_TITLES[id] ?? id,
      status: p.price?.value != null ? 'AVAILABLE' : 'SOLD_OUT',
      statusText: p.price?.value != null ? 'Available' : 'Sold Out',
      combinedPrice: p.price?.value ?? null,
      basePrice: null,
    };
  }
  return out;
}

export async function fetchWatch(params, progress = () => {}) {
  progress('Searching Celebrity…');
  const cruises = [];
  let skip = 0;
  for (;;) {
    const r = await postJson(GRAPH, {
      query: QUERY,
      variables: { filters: params.filters || '', pagination: { count: 10, skip } },
    }, HEADERS);
    if (r.errors?.length) throw new Error(`Celebrity API: ${r.errors[0].message}`);
    const results = r.data?.cruiseSearch?.results;
    cruises.push(...(results?.cruises ?? []));
    skip += 10;
    if (!results || cruises.length >= (results.total ?? 0) || !(results.cruises ?? []).length) break;
    progress(`Celebrity results ${cruises.length}/${results.total}…`);
  }

  return cruises.filter((c) => c.id).map((c) => {
    const it = c.masterSailing?.itinerary ?? {};
    const rawDays = it.days ?? [];
    const portNames = rawDays
      .map(normalizeDay)
      .filter((d) => d.type === 'PORT')
      .map((d) => d.title);
    const sailings = (c.sailings ?? []).filter((s) => s.id).map((s) => ({
      sailingId: s.id,
      packageId: it.code ?? null,
      sailStart: s.startDate ?? null,
      sailEnd: s.endDate ?? null,
      pricing: normalizePricing(s.stateroomClassPricing),
      days: rawDays.map(normalizeDay),
      displayDays: rawDays.map((d) => displayDay(d, s.startDate)),
    }));
    return {
      code: c.id,
      packageId: it.code ?? null,
      title: it.name ?? c.id,
      shipCode: it.ship?.code ?? null,
      shipTitle: it.ship?.name ?? null,
      embPort: it.departurePort?.name ?? null,
      disembPort: portNames.length ? portNames[portNames.length - 1] : null,
      ports: [...new Set(portNames.slice(1, -1))],
      durationDays: it.totalNights ?? null,
      durationUnit: 'night',
      image: null,
      raw: { id: c.id, productViewLink: c.productViewLink, itineraryCode: it.code },
      sailings,
    };
  });
}
