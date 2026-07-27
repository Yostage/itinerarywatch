// Norwegian Cruise Line provider. Unofficial JSON endpoints behind ncl.com's
// search UI — nothing needed but a browser User-Agent.
import { getJson } from '../http.js';

const BASE = 'https://www.ncl.com';

export const line = 'ncl';
export const label = 'Norwegian';

export function matchesUrl(u) {
  return /(^|\.)ncl\.com$/.test(u.hostname);
}

// Same names ncl.com/vacations uses in its own URLs, so a pasted URL maps 1:1.
export const SEARCH_PARAM_KEYS = [
  'destinations', 'dates', 'durations', 'embPorts', 'ports', 'ships',
  'price', 'query', 'guests', 'stateroomTypes', 'itineraryCodes',
  'sailingIds', 'offers', 'coupons', 'packageIds', 'bundles', 'sort',
];

export function paramsFromUrl(u) {
  const params = {};
  for (const key of SEARCH_PARAM_KEYS) {
    const vals = u.searchParams.getAll(key);
    if (vals.length) params[key] = vals.join(',');
  }
  return params;
}

export function chips(params) {
  const label = {
    destinations: '', dates: '', durations: 'days: ', embPorts: 'from: ',
    ports: 'via: ', ships: '', price: 'max $', query: '🔎 ', stateroomTypes: '',
  };
  return Object.entries(params || {})
    .filter(([k]) => label[k] !== undefined)
    .flatMap(([k, v]) => String(v).split(',').map((x) => (label[k] || '') + x));
}

export function defaultName(params) {
  const bits = [];
  if (params.destinations) bits.push(params.destinations.split(',').join(' / '));
  if (params.durations) bits.push(`${params.durations} days`);
  if (params.dates) bits.push(params.dates.split(',').join(', '));
  if (params.ships) bits.push(params.ships.split(',').join(', '));
  if (params.query) bits.push(`“${params.query}”`);
  return bits.join(' · ') || 'All NCL cruises';
}

export function itineraryUrl(row) {
  return `${BASE}/vacation-builder?itineraryCode=${encodeURIComponent(row.code)}`;
}

const imageUrl = (src) => (src ? (src.startsWith('http') ? src : BASE + src) : null);

async function search(params, { limit = 20, offset = 0 } = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).length) sp.set(k, String(v));
  }
  sp.set('filterConfig', 'search-filters-configuration');
  sp.set('limit', String(limit));
  sp.set('offset', String(offset));
  return getJson(`${BASE}/api/v2/vacations/search?${sp}`);
}

// Filter options for the watch editor (NCL-only feature).
export async function filterOptions() {
  const result = await search({}, { limit: 1, offset: 0 });
  return result.filters;
}

// NCL day plans are per sailing (each sailing date has its own packageId).
function normalizeDay(d) {
  const ev = (d.events || [])[0] || {};
  return {
    day: d.day,
    type: ev.eventType ?? null, // PORT | AT_SEA | SCENIC
    title: ev.title ?? null,
    portCode: ev.portInfo?.code ?? null,
    schedule: ev.portInfo?.dailySchedule ?? null,
    tender: ev.portInfo?.isTender ?? false,
    overnight: ev.portInfo?.isOverNight ?? false,
  };
}

const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function displayDay(d) {
  const ev = (d.events || [])[0] || {};
  return {
    ...normalizeDay(d),
    date: ev.date ?? null,
    embark: ev.portInfo?.isEmbarkation ?? false,
    disembark: ev.portInfo?.isDisembarkation ?? false,
    description: stripHtml(ev.description),
    image: imageUrl(ev.images?.[0]?.path),
  };
}

function normalizePricing(stateroomTypesPricing) {
  const out = {};
  for (const cat of stateroomTypesPricing || []) {
    out[cat.code] = {
      title: cat.title ?? cat.code,
      status: cat.status ?? 'UNKNOWN',
      statusText: cat.statusText ?? '',
      combinedPrice: cat.combinedPrice ?? null,
      basePrice: cat.basePrice ?? null,
    };
  }
  return out;
}

// → normalized itinerary tree consumed by the poller.
export async function fetchWatch(params, progress = () => {}) {
  progress('Searching NCL…');
  const first = await search(params, { limit: 20, offset: 0 });
  const rawItineraries = [...(first.itineraries || [])];
  const total = first.total ?? rawItineraries.length;
  while (rawItineraries.length < total) {
    const page = await search(params, { limit: 20, offset: rawItineraries.length });
    if (!page.itineraries?.length) break;
    rawItineraries.push(...page.itineraries);
  }

  let done = 0;
  const itineraries = await Promise.all(rawItineraries.filter((r) => r.code).map(async (raw) => {
    const resp = await getJson(
      `${BASE}/api/vacation-builder/v2/itinerary/${encodeURIComponent(raw.code)}/sailings?numberOfGuests=2`
    );
    const results = (resp.results || []).filter((r) => r.sailing?.sailingId);
    const sailings = await Promise.all(results.map(async (result) => {
      const s = result.sailing;
      let days = null;
      let displayDays = null;
      if (s.packageId) {
        try {
          const events = await getJson(
            `${BASE}/api/vacation-builder/itinerary/${encodeURIComponent(raw.code)}/package/${encodeURIComponent(s.packageId)}/events`
          );
          days = (events || []).map(normalizeDay);
          displayDays = (events || []).map(displayDay);
        } catch (err) {
          console.error(`[ncl] day plan failed for sailing ${s.sailingId}:`, err.message);
        }
      }
      return {
        sailingId: s.sailingId,
        packageId: s.packageId ?? null,
        sailStart: s.sailStartDate ?? null,
        sailEnd: s.sailEndDate ?? null,
        pricing: normalizePricing(result.stateroomTypesPricing),
        days,
        displayDays,
      };
    }));
    done++;
    progress(`NCL itineraries ${done}/${rawItineraries.length}…`);
    return {
      code: raw.code,
      packageId: raw.packageId ?? null,
      title: raw.title ?? raw.code,
      shipCode: raw.ship?.code ?? null,
      shipTitle: raw.ship?.title ?? null,
      embPort: raw.embarkationPort?.title ?? null,
      disembPort: raw.disembarkationPort?.title ?? null,
      ports: (raw.portsOfCall || []).map((p) => p.title),
      durationDays: raw.duration?.days ?? null,
      durationUnit: 'day',
      image: imageUrl(raw.image?.src),
      raw,
      sailings,
    };
  }));
  return itineraries;
}
