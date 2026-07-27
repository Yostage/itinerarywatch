import * as ncl from './ncl.js';
import * as celebrity from './celebrity.js';
import * as viking from './viking.js';
import * as virgin from './virgin.js';

export const providers = [ncl, celebrity, viking, virgin];

export function get(lineCode) {
  const p = providers.find((x) => x.line === lineCode);
  if (!p) throw new Error(`Unknown cruise line: ${lineCode}`);
  return p;
}

export function forUrl(urlStr) {
  const u = new URL(urlStr);
  const p = providers.find((x) => x.matchesUrl(u));
  if (!p) {
    throw new Error(
      `Unsupported site: ${u.hostname}. Supported: ncl.com, celebritycruises.com, vikingcruises.com, virginvoyages.com.`
    );
  }
  return { provider: p, params: p.paramsFromUrl(u) };
}
