import * as ncl from './ncl.js';
import * as celebrity from './celebrity.js';

export const providers = [ncl, celebrity];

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
      `Unsupported site: ${u.hostname}. Supported: ncl.com, celebritycruises.com.`
    );
  }
  return { provider: p, params: p.paramsFromUrl(u) };
}
