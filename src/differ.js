// Snapshot diffing. Providers hand the poller normalized itineraries and
// sailings; these helpers decide what counts as a real change.

// Snapshot of what the user would consider "the itinerary changed" (route,
// ports, duration) — not prices, which are tracked per sailing per category.
export function itinerarySnapshot(it) {
  return {
    title: it.title ?? null,
    ship: it.shipTitle ?? null,
    embPort: it.embPort ?? null,
    disembPort: it.disembPort ?? null,
    ports: it.ports ?? [],
    durationDays: it.durationDays ?? null,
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

// Per-category comparison → change rows. A status flip is AVAILABILITY_CHANGED;
// a price move while available is PRICE_CHANGED. A category that disappears
// from the response (Celebrity drops sold-out classes) counts as sold out.
export function diffPricing(oldPricing, newPricing) {
  const changes = [];
  const cats = new Set([...Object.keys(oldPricing || {}), ...Object.keys(newPricing || {})]);
  for (const cat of cats) {
    const o = oldPricing?.[cat];
    const n = newPricing?.[cat];
    if (!o && n) {
      changes.push({
        type: 'AVAILABILITY_CHANGED', category: cat,
        old: { ...n, status: 'SOLD_OUT', statusText: 'Not offered', combinedPrice: null, basePrice: null },
        new: n,
      });
    } else if (o && !n) {
      changes.push({
        type: 'AVAILABILITY_CHANGED', category: cat,
        old: o,
        new: { ...o, status: 'SOLD_OUT', statusText: 'No longer offered', combinedPrice: null, basePrice: null },
      });
    } else if (o.status !== n.status) {
      changes.push({ type: 'AVAILABILITY_CHANGED', category: cat, old: o, new: n });
    } else if (o.combinedPrice !== n.combinedPrice) {
      changes.push({ type: 'PRICE_CHANGED', category: cat, old: o, new: n });
    }
  }
  return changes;
}

// Day-by-day plans; old/new null for removed/added days.
export function diffDays(oldDays, newDays) {
  if (!oldDays || !newDays) return [];
  const byDay = (arr) => new Map((arr || []).map((d) => [d.day, d]));
  const oldMap = byDay(oldDays);
  const newMap = byDay(newDays);
  const out = [];
  const allDays = [...new Set([...oldMap.keys(), ...newMap.keys()])].sort((a, b) => a - b);
  for (const day of allDays) {
    const o = oldMap.get(day);
    const n = newMap.get(day);
    if (!o || !n) { out.push({ day, old: o ?? null, new: n ?? null }); continue; }
    const fields = ['type', 'title', 'portCode', 'schedule', 'tender', 'overnight'];
    if (fields.some((f) => (o[f] ?? null) !== (n[f] ?? null))) out.push({ day, old: o, new: n });
  }
  return out;
}
