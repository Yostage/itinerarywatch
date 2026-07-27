// Snapshot normalization + diffing. Snapshots capture what the user would
// consider "the itinerary changed" (route, ports, duration) — not prices,
// which are tracked per sailing per cabin category.

export function normalizeItinerary(raw) {
  return {
    title: raw.title ?? null,
    ship: raw.ship?.title ?? null,
    embPort: raw.embarkationPort?.title ?? null,
    disembPort: raw.disembarkationPort?.title ?? null,
    ports: (raw.portsOfCall || []).map((p) => p.title),
    durationDays: raw.duration?.days ?? null,
  };
}

export function diffItinerary(oldSnap, newSnap) {
  if (!oldSnap) return null;
  const fields = ['title', 'ship', 'embPort', 'disembPort', 'ports', 'durationDays'];
  const changed = fields.filter(
    (f) => JSON.stringify(oldSnap[f] ?? null) !== JSON.stringify(newSnap[f] ?? null)
  );
  if (!changed.length) return null;
  const pick = (snap) => Object.fromEntries(changed.map((f) => [f, snap[f] ?? null]));
  return { old: pick(oldSnap), new: pick(newSnap), fields: changed };
}

// → { INSIDE: {status, statusText, combinedPrice, basePrice, title}, ... }
export function normalizePricing(stateroomTypesPricing) {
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

// Per-category comparison → change rows. A status flip is AVAILABILITY_CHANGED;
// a price move while available is PRICE_CHANGED.
export function diffPricing(oldPricing, newPricing) {
  const changes = [];
  const cats = new Set([...Object.keys(oldPricing || {}), ...Object.keys(newPricing || {})]);
  for (const cat of cats) {
    const o = oldPricing?.[cat];
    const n = newPricing?.[cat];
    if (!o || !n) continue; // category list itself changing is not worth a row
    if (o.status !== n.status) {
      changes.push({ type: 'AVAILABILITY_CHANGED', category: cat, old: o, new: n });
    } else if (o.combinedPrice !== n.combinedPrice) {
      changes.push({ type: 'PRICE_CHANGED', category: cat, old: o, new: n });
    }
  }
  return changes;
}
