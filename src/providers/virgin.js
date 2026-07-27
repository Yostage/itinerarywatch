// Virgin Voyages provider. The find-a-voyage page is a Next.js app whose
// server-rendered RSC flight stream embeds the complete dataset: every
// sailing (with per-sailing port sequence, prices, and cabin availability),
// a package dictionary (code → name/image), and a port dictionary. One page
// fetch covers the whole fleet; watch params filter locally.
export const line = 'virgin';
export const label = 'Virgin Voyages';

const BASE = 'https://www.virginvoyages.com';
const PAGE = `${BASE}/book/voyage-planner/find-a-voyage?currencyCode=USD`;

export function matchesUrl(u) {
  return /(^|\.)virginvoyages\.com$/.test(u.hostname);
}

// Keep the recognizable filter params; everything in the URL is preserved so
// the watch can be reconstructed, but only ports/regions filter results.
export function paramsFromUrl(u) {
  const params = {};
  for (const key of ['selectedPorts', 'selectedRegions', 'packageCode']) {
    const v = u.searchParams.get(key);
    if (v) params[key] = v;
  }
  return params;
}

// Port code → name map harvested from the live voyage-planner payload
// (2026-07); unknown codes fall back to the code itself.
const PORT_NAMES = {
  ACE: 'Lanzarote', AEY: 'Akureyri', AGP: 'Málaga', AJA: 'Ajaccio', ALC: 'Alicante',
  ALY: 'Alexandria', AMS: 'Amsterdam', ANU: "St. John's", AST: 'Astoria', ATH: 'Athens',
  AUA: 'Oranjestad', BCN: 'Barcelona', BFT: 'Belfast', BGI: 'Bridgetown', BGO: 'Bergen',
  BGP: 'Prince Christian Sound', BIL: 'Bilbao', BIM: 'Bimini', BOS: 'Boston',
  BOY: 'New York City', BXN: 'Bodrum', BZE: 'Belize City', CAD: 'Seville (Cádiz)',
  CAG: 'Cagliari', CAS: 'Casablanca', CBJ: 'Cabo Rojo', CEQ: 'Cannes', CFU: 'Corfu',
  CHR: 'Chania', CHS: 'Charleston', CIV: 'Rome', CKI: 'Catalina Island', CMA: 'Costa Maya',
  CSL: 'Cabo San Lucas', CTA: 'Catania', CTG: 'Cartagena', CZM: 'Cozumel', DBV: 'Dubrovnik',
  DUB: 'Dublin', EDI: 'Edinburgh', END: 'Endicott Arm', EPM: 'Eastport', ESE: 'Ensenada',
  EYW: 'Key West', FDF: 'Fort-de-France', FLR: 'Florence/Pisa', FNC: 'Funchal',
  FPO: 'Freeport', GDT: 'Grand Turk', GEC: 'George Town', GGS: 'Glasgow', GOH: 'Nuuk',
  HAL: 'Halifax', HAM: 'Hamburg', HBE: 'Hubbard Glacier', HNS: 'Haines', IBZ: 'Ibiza',
  IOL: 'Stornoway', ISA: 'Ísafjörður', ISP: 'Inside Passage', IST: 'Istanbul',
  IVG: 'Invergordon', JJU: 'Qaqortoq', JMK: 'Mykonos', JNU: 'Juneau', JTR: 'Santorini',
  KOP: 'Koper', KRA: 'Kralendijk', KTN: 'Ketchikan', KTR: 'Kotor', KUS: 'Ephesus',
  KWF: 'Royal Naval Dockyard', KWL: 'Kirkwall', LAP: 'La Paz', LAX: 'Los Angeles',
  LCG: 'La Coruña', LER: 'Lerwick', LIS: 'Lisbon', LPA: 'Las Palmas', LPL: 'Liverpool',
  LVN: 'Bordeaux', MDC: 'Marina di Carrara', MIA: 'Miami', MLA: 'Valletta',
  MRS: 'Marseille', MZT: 'Mazatlán', NAP: 'Naples', NAS: 'Nassau', NPT: 'Newport',
  OCJ: 'Ocho Rios', ONX: 'Colón', OPO: 'Porto', PAS: 'Puntarenas', PCN: 'Panama Canal',
  PDL: 'Ponta Delgada', PGO: 'Progreso', PME: 'Portsmouth', PMI: 'Palma de Mallorca',
  PMO: 'Palermo', POP: 'Puerto Plata', PRQ: 'Puerto Quetzal', PRR: 'Prince Rupert',
  PSO: 'Icy Strait Point', PTY: 'Panama City', PVR: 'Puerto Vallarta', PWM: 'Portland',
  QUE: 'Québec City', RAV: 'Ravenna', REY: 'Reykjavik', RHO: 'Rhodes', RSU: 'Roseau',
  RTB: 'Roatán', SAL: 'Salerno', SAM: 'Samaná', SAN: 'San Diego', SAR: 'Sarandë',
  SBA: 'Santa Barbara', SCT: 'Tenerife', SEA: 'Seattle', SFO: 'San Francisco',
  SGY: 'Skagway', SIG: 'Siglufjörður', SIT: 'Sitka', SJB: 'Saint John',
  SJF: "St. John's NL", SJU: 'San Juan', SKB: 'Basseterre', SLU: 'Castries',
  SML: 'Portofino', SPE: 'La Spezia', SPU: 'Split', STT: 'St. Thomas', STX: 'St. Croix',
  SVD: 'Kingstown', SXM: 'Philipsburg', TFJ: 'Tracy Arm Fjord', TLN: 'Toulon',
  TNG: 'Tangier', TOV: 'Tortola', TRS: 'Venice', VAN: 'Vancouver',
  VFM: 'Nice', VIC: 'Victoria', VLC: 'Valencia', WIL: 'Willemstad', ZEE: 'Bruges',
};
const shortPort = (code) => PORT_NAMES[code] ?? code;
const listWithMore = (names, max = 3) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`;
const titleCaseWords = (s) => String(s).toLowerCase().replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function chips(params) {
  const out = [];
  if (params.selectedRegions) out.push(...params.selectedRegions.split(',').map(titleCaseWords));
  if (params.selectedPorts) out.push(...params.selectedPorts.split(',').map(shortPort));
  if (params.packageCode) out.push(params.packageCode);
  return out.length ? out : ['all voyages'];
}

export function defaultName(params) {
  const bits = [];
  if (params.selectedRegions) bits.push(params.selectedRegions.split(',').map(titleCaseWords).join(', '));
  if (params.selectedPorts) bits.push(listWithMore(params.selectedPorts.split(',').map(shortPort)));
  if (params.packageCode) bits.push(params.packageCode);
  return bits.length ? bits.join(' · ') : 'All Virgin voyages';
}

export function searchUrl(params) {
  const sp = new URLSearchParams();
  for (const key of ['selectedPorts', 'selectedRegions', 'packageCode']) {
    if (params?.[key]) sp.set(key, params[key]);
  }
  sp.set('currencyCode', 'USD');
  return `${BASE}/book/voyage-planner/find-a-voyage?${sp}`;
}

export function itineraryUrl() {
  return PAGE;
}

function extractJson(str, start) {
  const open = str[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < str.length; i++) {
    const c = str[i];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === open) depth++;
    else if (c === close) { depth--; if (!depth) return JSON.parse(str.slice(start, i + 1)); }
  }
  throw new Error('Virgin flight payload: unbalanced JSON');
}

async function fetchDataset() {
  const html = await fetch(PAGE, {
    headers: {
      'User-Agent': process.env.WATCH_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html',
    },
  }).then((r) => {
    if (!r.ok) throw new Error(`Virgin voyage planner HTTP ${r.status}`);
    return r.text();
  });
  let flight = '';
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    try { flight += JSON.parse('"' + m[1] + '"'); } catch { /* skip */ }
  }
  const sa = flight.indexOf('"sailingsAvailability":{"data":{"data":');
  if (sa === -1) throw new Error('Virgin flight payload: sailings block not found (page layout changed?)');
  const sailings = extractJson(flight, flight.indexOf('[', sa));

  const packages = new Map();
  {
    // Package dictionary entries look like {"navigationOrder":n,"id":"7NSBE","name":"...","image":{...}}
    const re2 = /\{"navigationOrder":\d+,"id":"([A-Z0-9]+)","name":"((?:[^"\\]|\\.)*)","image":/g;
    let m2;
    while ((m2 = re2.exec(flight)) !== null) {
      if (!packages.has(m2[1])) {
        let image = null;
        try {
          const obj = extractJson(flight, m2.index);
          image = obj.image?.src ?? null;
        } catch { /* keep null */ }
        packages.set(m2[1], { name: JSON.parse('"' + m2[2] + '"'), image });
      }
    }
  }

  const portNames = new Map();
  {
    const re3 = /\{"name":"((?:[^"\\]|\\.)*)","code":"([A-Z0-9]{2,4})","navigationOrder"/g;
    let m3;
    while ((m3 = re3.exec(flight)) !== null) {
      if (!portNames.has(m3[2])) portNames.set(m3[2], JSON.parse('"' + m3[1] + '"'));
    }
  }
  return { sailings, packages, portNames };
}

const titleCase = (s) => String(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

// Editor pickers derived from the live dataset (cached an hour).
let dsCache = { at: 0, data: null };
export async function editorOptions() {
  if (!dsCache.data || Date.now() - dsCache.at > 60 * 60 * 1000) {
    dsCache = { at: Date.now(), data: await fetchDataset() };
  }
  const { sailings, portNames } = dsCache.data;
  const regions = [...new Set(sailings.map((s) => s.region).filter(Boolean))].sort();
  const usedPorts = new Set(sailings.flatMap((s) => [...(s.ports ?? []), s.homePort]).filter(Boolean));
  return {
    selectedRegions: {
      title: 'Region',
      options: regions.map((r) => ({ code: r, title: titleCase(r.replace(/[_-]+/g, ' ')) })),
    },
    selectedPorts: {
      title: 'Visits port',
      options: [...usedPorts]
        .map((code) => ({ code, title: portNames.get(code) ?? PORT_NAMES[code] ?? code }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    },
  };
}

export async function fetchWatch(params, progress = () => {}) {
  progress('Loading Virgin voyage planner…');
  const { sailings, packages, portNames } = await fetchDataset();
  const portName = (code) => portNames.get(code) ?? code;

  let filtered = sailings.filter((s) => s.packageCode && s.startDate);
  if (params.packageCode) {
    const want = new Set(params.packageCode.split(','));
    filtered = filtered.filter((s) => want.has(s.packageCode));
  }
  if (params.selectedPorts) {
    const want = new Set(params.selectedPorts.split(','));
    filtered = filtered.filter((s) => (s.ports ?? []).some((p) => want.has(p)) || want.has(s.homePort));
  }
  if (params.selectedRegions) {
    const want = params.selectedRegions.split(',').map((r) => r.toUpperCase().replace(/\W+/g, ''));
    filtered = filtered.filter((s) => want.some((w) => String(s.region ?? '').toUpperCase().replace(/\W+/g, '').includes(w)));
  }

  const byPackage = new Map();
  for (const s of filtered) {
    if (!byPackage.has(s.packageCode)) byPackage.set(s.packageCode, []);
    byPackage.get(s.packageCode).push(s);
  }

  progress(`Virgin: ${filtered.length} sailings across ${byPackage.size} voyages`);
  return [...byPackage.entries()].map(([code, group]) => {
    group.sort((a, b) => a.startDate.localeCompare(b.startDate));
    const pkg = packages.get(code);
    const richest = group.reduce((a, b) => ((b.ports?.length ?? 0) > (a.ports?.length ?? 0) ? b : a));
    const routePorts = (richest.ports ?? []).map(portName);
    const shipCodes = [...new Set(group.map((g) => g.shipCode).filter(Boolean))];
    const shipTitle = shipCodes.map((c) => ({ SC: 'Scarlet Lady', VL: 'Valiant Lady', RS: 'Resilient Lady', BR: 'Brilliant Lady' }[c] ?? `Ship ${c}`)).join(' / ');

    const sailingsOut = group.map((s) => {
      const pricing = {
        FARE: {
          title: 'From (per sailor)',
          status: s.minPrice != null ? 'AVAILABLE' : 'SOLD_OUT',
          statusText: (s.classificationCodes ?? []).includes('ALMOSTSOLDOUT') ? 'Almost sold out' : (s.minPrice != null ? 'Available' : 'Sold Out'),
          combinedPrice: s.minPrice ?? null,
          basePrice: s.maxPrice ?? null,
        },
      };
      for (const cab of s.availableCabinTypes ?? []) {
        const key = String(cab.meta ?? '').toUpperCase().replace(/\W+/g, '_');
        if (!key) continue;
        pricing[key] = { title: titleCase(cab.meta), status: 'AVAILABLE', statusText: 'Available', combinedPrice: null, basePrice: null };
      }
      const days = (s.ports ?? []).length
        ? s.ports.map((p, i) => ({
            day: i + 1,
            type: portName(p).includes('(Cruising)') ? 'SCENIC' : 'PORT',
            title: portName(p),
            portCode: p,
            schedule: null, tender: false, overnight: false,
          }))
        : null;
      return {
        sailingId: `${s.packageCode}-${s.startDate}`,
        packageId: s.packageCode,
        sailStart: s.startDate,
        sailEnd: s.endDate ?? null,
        pricing,
        days,
        displayDays: days ? days.map((d) => ({ ...d, date: null, embark: false, disembark: false, description: '', image: null })) : null,
      };
    });

    return {
      code,
      packageId: code,
      title: pkg?.name ?? code,
      shipCode: shipCodes.join(','),
      shipTitle: shipTitle || 'Virgin Voyages',
      embPort: portName(richest.homePort),
      disembPort: portName(richest.homePort),
      ports: [...new Set(routePorts)],
      durationDays: richest.duration ?? null,
      durationUnit: 'night',
      image: pkg?.image ?? null,
      raw: { packageCode: code, region: richest.region },
      sailings: sailingsOut,
    };
  });
}
