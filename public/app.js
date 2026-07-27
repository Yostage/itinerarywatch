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
      if (!c.old) {
        return { cls: 'add', tag: 'Day added', html: `Day ${c.new?.day}: ${esc(c.new?.title ?? '?')}${esc(when)}` };
      }
      if (!c.new) {
        return { cls: 'del', tag: 'Day removed', html: `Day ${c.old?.day} (was ${esc(c.old?.title ?? '?')})${esc(when)}` };
      }
      const bits = [];
      if (c.old.title !== c.new.title || c.old.type !== c.new.type) {
        bits.push(`${esc(c.old.title ?? c.old.type)} <span class="arrow">→</span> ${esc(c.new.title ?? c.new.type)}`);
      }
      if ((c.old.schedule ?? null) !== (c.new.schedule ?? null)) {
        bits.push(`hours ${esc(c.old.schedule || '—')} <span class="arrow">→</span> ${esc(c.new.schedule || '—')}`);
      }
      if (c.old.tender !== c.new.tender) bits.push(c.new.tender ? 'now a tender port' : 'no longer a tender port');
      if (c.old.overnight !== c.new.overnight) bits.push(c.new.overnight ? 'now an overnight stay' : 'no longer overnight');
      return {
        cls: 'mod', tag: 'Day changed',
        html: `Day ${c.new.day}${c.old.title === c.new.title ? ` (${esc(c.new.title)})` : ''}: ${bits.join(' · ')}${esc(when)}`,
      };
    }
    case 'ITINERARY_CHANGED': {
      const bits = Object.keys(c.new || {}).map((f) => {
        const show = (v) => Array.isArray(v) ? v.join(', ') : String(v ?? '—');
        return `${esc(f)}: ${esc(show(c.old?.[f]))} <span class="arrow">→</span> ${esc(show(c.new?.[f]))}`;
      });
      return { cls: 'mod', tag: 'Itinerary changed', html: bits.join('<br>') };
    }
    default:
      return { cls: '', tag: c.type, html: '' };
  }
}

function changeRow(c, { showItinerary = true } = {}) {
  const d = describeChange(c);
  const itinLink = showItinerary && c.itineraryCode
    ? `<a class="itin" href="#/itinerary/${esc(c.itineraryCode)}">${esc(c.itineraryTitle || c.itineraryCode)}${c.ship ? ' · ' + esc(c.ship) : ''}</a>`
    : '';
  return `<div class="change">
    <span class="tag ${d.cls}">${esc(d.tag)}</span>
    <span class="what">${d.html}${itinLink}</span>
    <time>${esc(fmtAgo(c.detectedAt))}</time>
  </div>`;
}

/* ---------- views ---------- */
async function viewHome() {
  const watches = await api('/watches');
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
            <span>${w.itineraryCount} itinerar${w.itineraryCount === 1 ? 'y' : 'ies'}</span>
            <span>checked ${esc(fmtAgo(w.lastPolledAt))}</span>
            ${w.active ? '' : '<span>⏸ paused</span>'}
          </div>
        </div>`).join('')}
    </div>`;
}

function paramChips(w) {
  const lineChip = w.lineLabel ? `<span class="chip">${esc(w.lineLabel)}</span>` : '';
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
        const isNew = it.firstSeen && s.firstSeen > it.firstSeen;
        return `<tr>
          <td><a href="#/sailing/${esc(s.sailingId)}">${esc(fmtDate(s.sailStart))}</a>${isNew ? ' <span class="new-flag">NEW</span>' : ''}</td>
          ${cols.map(([code]) => {
            const p = s.pricing?.[code];
            if (!p) return '<td>—</td>';
            if (p.status === 'AVAILABLE') return `<td>${fmtMoney(p.combinedPrice)}</td>`;
            if (p.status === 'SOLD_OUT') return '<td class="soldout">Sold out</td>';
            return `<td class="solo">${esc(p.statusText || p.status)}</td>`;
          }).join('')}
        </tr>`;
      }).join('')}
    </tbody>
  </table></div>`;
}

function itineraryCard(it, { expandable = true } = {}) {
  const img = it.image
    ? `<img src="${esc(it.image)}" alt="" loading="lazy">`
    : '<div class="noimg"></div>';
  return `<div class="card itin-card" id="itin-${esc(it.code)}">
    <div class="itin-head" ${expandable ? `onclick="toggleSailings('${esc(it.code)}')"` : ''}>
      ${img}
      <div class="itin-body">
        <span class="ship">${esc(it.ship ?? '')}${it.lineLabel ? ` <span class="chip neutral linechip">${esc(it.lineLabel)}</span>` : ''}</span>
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
  $app.innerHTML = `
    <div class="page-head">
      <h1>${esc(watch.name)}</h1>
      <a class="btn small ghost" href="#/edit/${watch.id}">Edit</a>
      <button class="btn small danger" id="delWatch">Delete</button>
      <div class="sub">
        <span class="chips">${paramChips(watch)}</span>
        · ${itineraries.length} itineraries · checked ${esc(fmtAgo(watch.lastPolledAt))}
      </div>
    </div>
    ${itineraries.length
      ? `<div class="itin-list">${itineraries.map((it) => itineraryCard(it)).join('')}</div>`
      : `<div class="empty"><p>${watch.lastPolledAt ? 'No itineraries match this search right now.' : '⏳ First check is running — results will appear shortly.'}</p></div>`}
  `;
  document.getElementById('delWatch').onclick = async () => {
    if (!confirm(`Delete watch “${watch.name}”?`)) return;
    await api(`/watches/${watch.id}`, { method: 'DELETE' });
    location.hash = '#/';
  };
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
    <h2 class="section-title">Change history</h2>
    ${changes.length
      ? `<div class="changes timeline">${changes.map((c) => changeRow({ ...c, itineraryCode: null }, { showItinerary: false })).join('')}</div>`
      : `<p class="hint">No changes since we started watching (${esc(fmtDate(it.firstSeen))}). Changes to the route, sailing list, prices, and availability will appear here.</p>`}
  `;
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
      <h1>${esc(fmtDate(s.sailStart))} – ${esc(fmtDate(s.sailEnd))}</h1>
      <div class="sub">
        <a href="#/itinerary/${esc(s.itineraryCode)}">${esc(s.itineraryTitle)}</a> · ${esc(s.ship ?? '')}
        ${s.removedAt ? ' · <strong>no longer listed</strong>' : ''}
        · <a href="${esc(s.nclUrl)}" target="_blank" rel="noopener">book on ${esc(s.lineLabel ?? 'the cruise line')} ↗</a>
      </div>
    </div>
    <div class="chips" style="margin-bottom:1rem">${priceChips}</div>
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
}

async function viewChanges() {
  const changes = await api('/changes?limit=200');
  document.title = 'Changes — ItineraryWatch';
  $app.innerHTML = `
    <div class="page-head"><h1>Changes</h1>
      <div class="sub">Everything that changed on watched searches, newest first. Baseline data from a watch's first check is not shown.</div>
    </div>
    ${changes.length
      ? `<div class="changes">${changes.map((c) => changeRow(c)).join('')}</div>`
      : '<div class="empty"><p>No changes detected yet. After the next polls, new sailings, price moves, and itinerary edits show up here.</p></div>'}
  `;
}

async function viewEditor(editId = null) {
  document.title = (editId ? 'Edit watch' : 'New watch') + ' — ItineraryWatch';
  let existing = null;
  if (editId) {
    const all = await api('/watches');
    existing = all.find((w) => w.id === Number(editId));
  }
  const picks = {};      // dimension -> Set of codes
  if (existing) {
    for (const [k, v] of Object.entries(existing.params)) picks[k] = new Set(String(v).split(','));
  }
  $app.innerHTML = `
    <div class="page-head"><h1>${existing ? 'Edit watch' : 'New watch'}</h1></div>
    <div class="card editor">
      <label>Name (optional)</label>
      <input type="text" id="wName" placeholder="e.g. Alaska next summer" value="${esc(existing?.name ?? '')}">
      <label>Paste a cruise search link (NCL, Celebrity, Viking, or Virgin)</label>
      <input type="text" id="wUrl" placeholder="https://www.ncl.com/vacations?destinations=ALASKA… or a Celebrity / Viking / Virgin search URL" inputmode="url">
      <p class="hint">Filter a search on <a href="https://www.ncl.com/vacations" target="_blank" rel="noopener">ncl.com ↗</a>, <a href="https://www.celebritycruises.com/cruises" target="_blank" rel="noopener">celebritycruises.com ↗</a>, or <a href="https://www.virginvoyages.com/book/voyage-planner/find-a-voyage" target="_blank" rel="noopener">virginvoyages.com ↗</a> and paste the address. For <a href="https://www.vikingcruises.com/oceans/search-cruises/index.html" target="_blank" rel="noopener">Viking ↗</a>, paste a specific cruise's page (or the search page to watch everything, adding ?q=words to narrow).</p>
      <div class="or">— or pick NCL filters —</div>
      <div id="pickers"><p class="hint">Loading NCL filter options…</p></div>
      <div class="editor-actions">
        <button class="btn" id="wSave">${existing ? 'Save changes' : 'Create watch'}</button>
        <a class="btn ghost" href="${existing ? '#/watch/' + existing.id : '#/'}">Cancel</a>
      </div>
      <div class="error-box" id="wError"></div>
    </div>`;

  // pickers
  (async () => {
    try {
      const dims = await api('/ncl/filters');
      const order = ['destinations', 'durations', 'dates', 'embPorts', 'ships'];
      const nice = { destinations: 'Destination', durations: 'Duration (days)', dates: 'Sailing month', embPorts: 'Departure port', ships: 'Ship' };
      document.getElementById('pickers').innerHTML = order
        .filter((k) => dims[k])
        .map((k) => `
          <label>${esc(nice[k] || k)}</label>
          <div class="pickgroup" data-dim="${k}">
            ${dims[k].options.map((o) => `
              <button type="button" class="pick ${picks[k]?.has(o.code) ? 'on' : ''}" data-code="${esc(o.code)}">
                ${esc(o.title)}${k === 'dates' ? ' ' + esc(String(o.code).split('-')[1] ?? '') : ''}
              </button>`).join('')}
          </div>`).join('');
      document.getElementById('pickers').addEventListener('click', (e) => {
        const btn = e.target.closest('.pick');
        if (!btn) return;
        const dim = btn.closest('.pickgroup').dataset.dim;
        picks[dim] ??= new Set();
        if (picks[dim].has(btn.dataset.code)) { picks[dim].delete(btn.dataset.code); btn.classList.remove('on'); }
        else { picks[dim].add(btn.dataset.code); btn.classList.add('on'); }
      });
    } catch (err) {
      document.getElementById('pickers').innerHTML =
        `<p class="hint">Couldn't load NCL filter options (${esc(err.message)}). You can still paste a URL above.</p>`;
    }
  })();

  document.getElementById('wSave').onclick = async () => {
    const name = document.getElementById('wName').value.trim();
    const url = document.getElementById('wUrl').value.trim();
    const params = Object.fromEntries(
      Object.entries(picks).filter(([, set]) => set.size).map(([k, set]) => [k, [...set].join(',')])
    );
    const body = url ? { name, url } : { name, params };
    const $err = document.getElementById('wError');
    $err.textContent = '';
    try {
      const w = existing
        ? await api(`/watches/${existing.id}`, { method: 'PUT', body })
        : await api('/watches', { method: 'POST', body });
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
  document.querySelector('[data-nav="watches"]').classList.toggle('active', route !== 'changes');
  document.querySelector('[data-nav="changes"]').classList.toggle('active', route === 'changes');
  try {
    if (!route) await viewHome();
    else if (route === 'new') await viewEditor();
    else if (route === 'edit') await viewEditor(arg);
    else if (route === 'watch') await viewWatch(arg);
    else if (route === 'itinerary') await viewItinerary(decodeURIComponent(arg));
    else if (route === 'sailing') await viewSailing(decodeURIComponent(arg));
    else if (route === 'changes') await viewChanges();
    else await viewHome();
  } catch (err) {
    $app.innerHTML = `<div class="empty"><p>⚠ ${esc(err.message)}</p><p><a href="#/">Back to watches</a></p></div>`;
  }
}

window.addEventListener('hashchange', render);
render();
refreshStatus();
