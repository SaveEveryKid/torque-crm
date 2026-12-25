import { json } from './env';

/**
 * INVENTORY from singingrivertoyota.com (read-only). The site's pages load
 * their vehicles from its inventory service, with a public key that's in every
 * page. Torque's server reads that setup from the site and passes the
 * vehicles through:
 *
 *   GET /dealer/vehicles?page=1   up to 250 vehicles (new and used), photos and prices included
 *   GET /dealer/photo?url=…       one of their photos (so Torque can crop the store's logo off it)
 */
export const DEALER = 'https://www.singingrivertoyota.com';
/** The most the service gives at once. */
const PER_PAGE = 250;
const FIELDS = ['vin', 'stock', 'type', 'year', 'make', 'model', 'trim', 'mileage', 'vdp_url', 'body_details', 'styles', 'mechanical', 'pricing', 'dealer', 'media', 'status', 'in_transit', 'date_in_stock'];

export interface SiteSearch {
  /** …/api/v1/listings/<store id>/search */
  url: string;
  apiKey: string;
}

/** The setup in the site's page: SEARCH_SERVICE = {"apiUrl":…,"ccid":…,"apiKey":…}. */
export function parseSiteSearch(html: string): SiteSearch {
  const read = (name: string) => {
    const at = html.search(/SEARCH_SERVICE\s*=\s*\{/);
    if (at < 0) return '';
    const m = new RegExp(`"${name}"\\s*:\\s*"?([^",}]+)`).exec(html.slice(at, at + 4000));
    return (m?.[1] ?? '').replace(/\\\//g, '/');
  };
  const apiUrl = read('apiUrl');
  const ccid = read('ccid');
  const apiKey = read('apiKey');
  if (!/^https:\/\/[\w.-]+\.carscommerce\.inc$/.test(apiUrl) || !/^\d+$/.test(ccid) || !/^[\w-]+$/.test(apiKey)) throw new Error("Couldn't find the inventory on the dealer's page (the site may have changed).");
  return { url: `${apiUrl}/api/v1/listings/${ccid}/search`, apiKey };
}

let saved: { at: number; s: SiteSearch } | null = null;
async function siteSearch(force = false): Promise<SiteSearch> {
  if (!force && saved && Date.now() - saved.at < 6 * 3_600_000) return saved.s;
  const res = await fetch(`${DEALER}/used-vehicles/`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    cf: { cacheTtl: 900, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`The dealer's website answered ${res.status}. Try again in a minute.`);
  saved = { at: Date.now(), s: parseSiteSearch(await res.text()) };
  return saved.s;
}

const ask = (s: SiteSearch, page: number) =>
  fetch(s.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': s.apiKey },
    body: JSON.stringify({ page, perPage: PER_PAGE, sort: [{ field: 'low_price', order: 'asc' }], filters: { status: ['publish', 'modified', 'pend-sale'] }, requestedFields: FIELDS }),
  });

/** Where the site keeps vehicle photos (the only addresses /dealer/photo will read). */
export function isDealerPhoto(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && /(^|\.)(vehicle-images\.carscommerce\.inc|portphotos\.setoyota\.com|assetscs\.toyota\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

async function photo(raw: string): Promise<Response> {
  if (!isDealerPhoto(raw)) return json(400, { error: 'Only the dealer’s photos.' });
  const res = await fetch(raw, { redirect: 'manual', cf: { cacheTtl: 86400, cacheEverything: true } });
  const type = res.headers.get('Content-Type') ?? '';
  if (!res.ok || !/^image\/(jpeg|png|webp|avif|gif)\b/.test(type)) return json(502, { error: `The photo didn't load (${res.status}).` });
  return new Response(res.body, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
}

export async function dealer(request: Request, url: URL): Promise<Response> {
  if (url.pathname === '/dealer/photo' && request.method === 'GET')
    return photo(url.searchParams.get('url') ?? '').catch((e: Error) => json(502, { error: e.message }));
  if (url.pathname !== '/dealer/vehicles' || request.method !== 'GET') return json(404, { error: 'Not found.' });
  const page = Number(url.searchParams.get('page') ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 20) return json(400, { error: 'Bad page.' });
  try {
    let res = await ask(await siteSearch(), page);
    // A changed key: read the site's page again, once.
    if (res.status === 401 || res.status === 403) res = await ask(await siteSearch(true), page);
    if (!res.ok) return json(502, { error: `The dealer's inventory answered ${res.status}. Try again in a minute.` });
    // Passed straight through (it's big: reading it here would use up Cloudflare's free time per request).
    return new Response(res.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (e) {
    return json(502, { error: (e as Error).message });
  }
}
