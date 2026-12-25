import { json } from './env';

/**
 * INVENTORY from singingrivertoyota.com (read-only). The site's inventory runs
 * on Algolia search with a public, search-only key that every visitor's
 * browser gets. Torque's server reads that setup from the site and does the
 * search itself, so it works on any network (some block Algolia).
 *
 *   POST /dealer/search   { index?, params }  one search
 *   GET  /dealer/photos?path=/inventory/…/    every photo on one vehicle's page
 */
export const DEALER = 'https://www.singingrivertoyota.com';

export interface SiteSearch {
  appId: string;
  apiKey: string;
  index: string;
}

/** The search setup in the site's page: algoliaConfig = {"appId":…,"apiKeySearch":…,"indexName":…}. */
export function parseSiteSearch(html: string): SiteSearch {
  const m = /algoliaConfig\s*=\s*(\{[^{}]*\})/.exec(html);
  let c: { appId?: string; apiKeySearch?: string; indexName?: string } = {};
  try {
    c = m ? JSON.parse(m[1]) : {};
  } catch {
    /* reported below */
  }
  if (!c.appId || !/^\w+$/.test(c.appId) || !c.apiKeySearch || !c.indexName) throw new Error("Couldn't find the inventory search on the dealer's page (the site may have changed).");
  return { appId: c.appId, apiKey: c.apiKeySearch, index: c.indexName };
}

/** Every full-size photo of this vehicle on its page, in the site's order (its VIN is in each address). */
export function parsePhotos(html: string, vin: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/https?:(?:\\?\/){2}vehicle-images\.[^"'\s<>)&]+/g)) {
    const url = m[0].replace(/\\/g, '').split('?')[0];
    if (url.toLowerCase().includes(`/${vin.toLowerCase()}/`) && !url.includes('/thumbnails/')) out.add(url);
  }
  return [...out];
}

const page = (path: string) =>
  fetch(`${DEALER}${path}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    cf: { cacheTtl: 900, cacheEverything: true },
  });

let saved: { at: number; s: SiteSearch } | null = null;
async function siteSearch(force = false): Promise<SiteSearch> {
  if (!force && saved && Date.now() - saved.at < 6 * 3_600_000) return saved.s;
  const res = await page('/used-vehicles/');
  if (!res.ok) throw new Error(`The dealer's website answered ${res.status}. Try again in a minute.`);
  saved = { at: Date.now(), s: parseSiteSearch(await res.text()) };
  return saved.s;
}

const query = (s: SiteSearch, index: string, params: string) =>
  fetch(`https://${s.appId}-dsn.algolia.net/1/indexes/${encodeURIComponent(index)}/query`, {
    method: 'POST',
    headers: { 'X-Algolia-Application-Id': s.appId, 'X-Algolia-API-Key': s.apiKey, 'Content-Type': 'application/json', Referer: `${DEALER}/` },
    body: JSON.stringify({ params }),
  });

async function search(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { index?: unknown; params?: unknown } | null;
  if (typeof body?.params !== 'string' || body.params.length > 5000) return json(400, { error: 'Bad search.' });
  let s = await siteSearch();
  // The main list, or one of its sorted copies ("…_low_to_high").
  const pick = (x: SiteSearch) => (typeof body.index === 'string' && /^_\w+$/.test(body.index) ? `${x.index}${body.index}` : x.index);
  let res = await query(s, pick(s), body.params);
  if (res.status === 403) {
    s = await siteSearch(true);
    res = await query(s, pick(s), body.params);
  }
  if (!res.ok) return json(502, { error: `Inventory search failed (${res.status}).` });
  return new Response(res.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export async function dealer(request: Request, url: URL): Promise<Response> {
  try {
    if (url.pathname === '/dealer/search' && request.method === 'POST') return await search(request);
    if (url.pathname === '/dealer/photos' && request.method === 'GET') {
      const path = url.searchParams.get('path') ?? '';
      const vin = /^\/inventory\/[a-z0-9-]*-([a-z0-9]{17})\/$/i.exec(path)?.[1];
      if (!vin) return json(400, { error: 'Only vehicle pages.' });
      const res = await page(path);
      if (!res.ok) return json(502, { error: `The vehicle's page answered ${res.status}.` });
      return json(200, { photos: parsePhotos(await res.text(), vin) });
    }
    return json(404, { error: 'Not found.' });
  } catch (e) {
    return json(502, { error: (e as Error).message });
  }
}
