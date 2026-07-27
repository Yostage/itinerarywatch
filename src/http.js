// Shared HTTP helper for cruise-line APIs: browser UA, bounded concurrency
// (bursts like a browser tab, never like a scraper), one retry.
const UA = process.env.WATCH_USER_AGENT
  || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAX_IN_FLIGHT = 6;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let inFlight = 0;
const queue = [];

async function acquire() {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise((r) => queue.push(r));
  inFlight++;
}
function release() {
  inFlight--;
  queue.shift()?.();
}

async function request(url, options, attempt = 0) {
  await sleep(50 + Math.random() * 250);
  try {
    const res = await fetch(url, {
      ...options,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(options.headers || {}) },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    return await res.json();
  } catch (err) {
    if (attempt < 1) {
      await sleep(2500);
      return request(url, options, attempt + 1); // retry keeps its slot
    }
    throw err;
  }
}

export async function getJson(url, headers = {}) {
  await acquire();
  try { return await request(url, { headers }); } finally { release(); }
}

export async function postJson(url, body, headers = {}) {
  await acquire();
  try {
    return await request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } finally { release(); }
}
