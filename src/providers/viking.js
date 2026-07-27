// Viking provider. vikingcruises.com is a server-rendered site: the search
// page embeds the full itinerary list as an inline `viewModel = {...}` JSON,
// and per-sailing dates/prices come from a JSON POST used by the Dates &
// Pricing page. A watch tracks either one itinerary (paste its page URL) or a
// whole section (paste the search page URL, optionally with ?q=text added).
import { getJson, postJson } from '../http.js';

const BASE = 'https://www.vikingcruises.com';
const SECTIONS = ['oceans', 'rivers', 'expeditions'];

export const line = 'viking';
export const label = 'Viking';

const SHIP_NAMES = {
  OST: 'Viking Star', OSE: 'Viking Sea', OSY: 'Viking Sky', OSN: 'Viking Sun',
  OOR: 'Viking Orion', OJU: 'Viking Jupiter', OVE: 'Viking Venus',
  OMA: 'Viking Mars', ONE: 'Viking Neptune', OSA: 'Viking Saturn', OVS: 'Viking Vesta',
};
const shipName = (code) => SHIP_NAMES[code] ?? `Viking (${code})`;

export function matchesUrl(u) {
  return /(^|\.)vikingcruises\.com$/.test(u.hostname);
}

export function paramsFromUrl(u) {
  const segs = u.pathname.split('/').filter(Boolean);
  const section = SECTIONS.includes(segs[0]) ? segs[0] : 'oceans';
  const params = { section };
  // Itinerary page: /oceans/cruise-destinations/<region>/<slug>/(index|pricing).html
  const i = segs.indexOf('cruise-destinations');
  if (i !== -1 && segs[i + 2]) {
    params.slug = segs[i + 2];
    params.path = u.pathname; // keeps the exact page URL reconstructable
  }
  const q = u.searchParams.get('q');
  if (q) params.q = q;
  return params;
}

export function searchUrl(params) {
  if (params.path) return BASE + params.path;
  const section = SECTIONS.includes(params.section) ? params.section : 'oceans';
  return `${BASE}/${section}/search-cruises/index.html${params.q ? `?q=${encodeURIComponent(params.q)}` : ''}`;
}

export function editorOptions() {
  return {
    section: {
      title: 'Viking section (pick one; paste a specific cruise page URL to watch just that cruise)',
      single: true,
      options: SECTIONS.map((s) => ({ code: s, title: s[0].toUpperCase() + s.slice(1) })),
    },
  };
}

export function chips(params) {
  const out = [params.section ?? 'oceans'];
  if (params.slug) out.push(params.slug.replaceAll('-', ' '));
  if (params.q) out.push(`🔎 ${params.q}`);
  return out;
}

export function defaultName(params) {
  if (params.slug) return params.slug.replaceAll('-', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return `Viking ${params.section ?? 'oceans'}${params.q ? ` · “${params.q}”` : ''}`;
}

export function itineraryUrl(row) {
  try {
    const pageUrl = JSON.parse(row.raw_json ?? 'null')?.PageUrl;
    if (pageUrl) return pageUrl.startsWith('http') ? pageUrl : BASE + pageUrl;
  } catch { /* fall through */ }
  return BASE;
}

// "Day 6: Florence/Pisa (Livorno)" → normalized day
function parseDay(s, idx) {
  const m = String(s).match(/^Day\s+(\d+)\s*:\s*(.*)$/i);
  return {
    day: m ? Number(m[1]) : idx + 1,
    type: 'PORT',
    title: m ? m[2].trim() : String(s),
    portCode: null,
    schedule: null,
    tender: false,
    overnight: false,
  };
}

const parsePrice = (s) => {
  const m = String(s ?? '').replace(/[,$]/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

// "20260728" → "2026-07-28"
const isoDate = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const addDays = (iso, n) => {
  const dt = new Date(iso + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};

async function getSearchViewModel(section) {
  const html = await fetch(`${BASE}/${section}/search-cruises/index.html`, {
    headers: { 'User-Agent': process.env.WATCH_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' },
  }).then((r) => {
    if (!r.ok) throw new Error(`Viking search page HTTP ${r.status}`);
    return r.text();
  });
  const i = html.indexOf('viewModel = ');
  if (i === -1) throw new Error('Viking search page: embedded viewModel not found (page layout changed?)');
  const end = html.indexOf('</script>', i);
  return JSON.parse(html.slice(i + 12, html.lastIndexOf(';', end)));
}

function matchesQuery(r, q) {
  const hay = [
    r.VoyageName, r.Direction,
    ...(r.Regions ?? []), ...(r.Countries ?? []), ...(r.Cities ?? []),
  ].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

export async function fetchWatch(params, progress = () => {}) {
  const section = SECTIONS.includes(params.section) ? params.section : 'oceans';
  progress('Loading Viking search…');
  const vm = await getSearchViewModel(section);
  const value = vm.PageData.Value;
  const promo = value.CurrentPromoCode ?? '';
  let results = value.Results ?? [];
  if (params.slug) results = results.filter((r) => r.TcmId === params.slug);
  if (params.q) results = results.filter((r) => matchesQuery(r, params.q));

  let done = 0;
  return Promise.all(results.map(async (raw) => {
    const p = await postJson(`${BASE}/${section}/Core/DnPCruiseFullInfo?v=11`, {
      cruiseId: raw.TcmId, parameters: '', offerCode: promo,
    });
    if (p.errors?.length) console.error(`[viking] pricing for ${raw.TcmId}:`, p.errors.join('; '));
    const days = (raw.ItineraryDays ?? []).map(parseDay);
    const displayDays = days.map((d) => ({ ...d, date: null, embark: d.day === 1, disembark: d.day === (raw.Days ?? days.length), description: '', image: null }));

    const sailings = (p.cruises ?? []).filter((c) => c.PackageCode).map((c) => {
      const start = isoDate(String(c.DepartureDateString));
      const fromPrice = parsePrice(c.priceRange);
      const pricing = {
        FARE: {
          title: 'Fare from',
          status: fromPrice != null ? 'AVAILABLE' : 'SOLD_OUT',
          statusText: fromPrice != null ? 'Available' : 'Sold Out',
          combinedPrice: fromPrice,
          basePrice: null,
        },
      };
      for (const suite of c.availableSuiteTypes ?? []) {
        const key = String(suite).toUpperCase().replace(/\W+/g, '_');
        pricing[key] = {
          title: String(suite).replace(/\b\w/g, (ch) => ch.toUpperCase()),
          status: 'AVAILABLE', statusText: 'Available', combinedPrice: null, basePrice: null,
        };
      }
      return {
        sailingId: c.PackageCode,
        packageId: c.PackageCode,
        sailStart: start,
        sailEnd: addDays(start, (raw.Days ?? 1) - 1),
        pricing,
        days,
        displayDays: displayDays.map((d) => ({ ...d, date: addDays(start, d.day - 1) })),
        shipCode: c.Ship,
      };
    });

    const shipCodes = [...new Set(sailings.map((s) => s.shipCode).filter(Boolean))];
    const shipTitle = shipCodes.length > 3
      ? `${shipCodes.length} Viking ships`
      : shipCodes.map(shipName).join(' / ') || 'Viking';
    done++;
    progress(`Viking itineraries ${done}/${results.length}…`);
    return {
      code: raw.TcmId,
      packageId: raw.TcmId,
      title: raw.VoyageName ?? raw.TcmId,
      shipCode: shipCodes.join(','),
      shipTitle,
      embPort: days[0]?.title ?? null,
      disembPort: days[days.length - 1]?.title ?? null,
      ports: [...new Set(days.slice(1, -1).map((d) => d.title))],
      durationDays: raw.Days ?? days.length,
      durationUnit: 'day',
      image: raw.Image ? (raw.Image.startsWith('http') ? raw.Image : BASE + raw.Image) : null,
      raw: { TcmId: raw.TcmId, PageUrl: raw.PageUrl, Id: raw.Id, section },
      sailings,
    };
  }));
}
