import type { VehicleRef } from './types';

/**
 * INVENTORY from Singing River Toyota's website (read-only). Torque's server
 * does the search (worker/dealer.ts), the same one the site's own page uses.
 */
const DEALER_ORIGIN = 'https://www.singingrivertoyota.com';

/** The site's sort orders (each is a copy of the main list). */
export const SORTS: { indexName: string; label: string }[] = [
  { indexName: '', label: 'Recommended' },
  { indexName: '_low_to_high', label: 'Price: low to high' },
  { indexName: '_high_to_low', label: 'Price: high to low' },
  { indexName: '_mileage_low_to_high', label: 'Miles: low to high' },
];

export type Hit = Record<string, unknown> & { objectID: string };

export interface SearchResult {
  hits: Hit[];
  nbHits: number;
  page: number;
  nbPages: number;
  facets: Record<string, Record<string, number>>;
}

export interface SearchParams {
  query: string;
  page: number;
  index: string;
  filters: Record<string, string>;
  /** Default 24 (a page of cards). */
  perPage?: number;
  /** Only these fields (smaller answers when loading everything). */
  fields?: string[];
}

/** Search the dealer's inventory. */
export async function searchInventory(p: SearchParams): Promise<SearchResult> {
  const facetFilters = Object.entries(p.filters)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}:${v}`);
  const params = new URLSearchParams({ query: p.query, page: String(p.page), hitsPerPage: String(p.perPage ?? 24), facets: JSON.stringify(['*']), maxValuesPerFacet: '100' });
  if (p.fields) params.set('attributesToRetrieve', JSON.stringify(p.fields));
  if (facetFilters.length) params.set('facetFilters', JSON.stringify(facetFilters));
  let res: Response;
  try {
    res = await fetch('/dealer/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: p.index, params: params.toString() }) });
  } catch {
    throw new Error("Couldn't reach Torque's server. Check your internet and try again.");
  }
  const body = (await res.json().catch(() => ({}))) as Partial<SearchResult> & { error?: string };
  if (!res.ok) throw new Error(body.error || `Inventory search failed (${res.status}).`);
  return { hits: body.hits ?? [], nbHits: body.nbHits ?? 0, page: body.page ?? 0, nbPages: body.nbPages ?? 0, facets: body.facets ?? {} };
}

/** Every photo on the vehicle's own page (the search only carries the first). Falls back to what the unit has. */
export async function loadPhotos(u: Unit): Promise<string[]> {
  const path = u.url && u.url.startsWith(`${DEALER_ORIGIN}/inventory/`) ? new URL(u.url).pathname : null;
  if (!path) return u.photos;
  const res = await fetch(`/dealer/photos?path=${encodeURIComponent(path)}`).catch(() => null);
  const got = res?.ok ? (((await res.json().catch(() => ({}))) as { photos?: string[] }).photos ?? []) : [];
  return got.length ? got : u.photos;
}

/** Every unit matching a search (big pages, put together): for filters the website can't do itself. */
export async function searchAll(p: Omit<SearchParams, 'page' | 'perPage'>): Promise<SearchResult> {
  const first = await searchInventory({ ...p, page: 0, perPage: 200 });
  const hits = [...first.hits];
  for (let page = 1; page < Math.min(first.nbPages, 10); page++) hits.push(...(await searchInventory({ ...p, page, perPage: 200 })).hits);
  return { ...first, hits, nbHits: hits.length, page: 0, nbPages: 1 };
}

/** A search narrowed to units on (or not yet on) Facebook Marketplace, a page at a time. */
export function onFacebook(all: SearchResult, listed: Record<string, unknown>, want: 'not' | 'listed', page: number, perPage = 24): SearchResult {
  return onSites(all, [{ listed, want }], page, perPage);
}

/**
 * A search narrowed by where units are listed: Facebook Marketplace, OfferUp,
 * or both at once (a unit must pass every filter that isn't "all").
 */
export function onSites(all: SearchResult, sites: { listed: Record<string, unknown>; want: 'all' | 'not' | 'listed' }[], page: number, perPage = 24): SearchResult {
  const hits = all.hits.filter((h) => sites.every((s) => s.want === 'all' || (s.want === 'listed') === !!s.listed[h.objectID]));
  const nbPages = Math.max(1, Math.ceil(hits.length / perPage));
  const at = Math.min(page, nbPages - 1);
  return { ...all, hits: hits.slice(at * perPage, (at + 1) * perPage), nbHits: hits.length, page: at, nbPages };
}

/** Everything on the site, kept for 15 minutes. Asked for by type: the search stops at 1,000 per question. */
let everything: { at: number; units: Unit[] } | null = null;
const LIST_FIELDS = ['objectID', 'year', 'make', 'model', 'trim', 'type', 'body', 'price', 'our_price', 'internet_price', 'msrp', 'stock', 'vin', 'thumbnail', 'link', 'ext_color', 'int_color', 'Location', 'miles', 'fueltype', 'drivetrain', 'engine_description', 'transmission_description', 'capacity'];
export async function allUnits(fresh = false): Promise<Unit[]> {
  if (!fresh && everything && Date.now() - everything.at < 15 * 60_000) return everything.units;
  const found = new Map<string, Unit>();
  const load = async (filters: Record<string, string>) => {
    for (let page = 0; page < 10; page++) {
      const r = await searchInventory({ query: '', page, index: '', filters, perPage: 200, fields: LIST_FIELDS });
      for (const h of r.hits) found.set(h.objectID, readUnit(h));
      if (page + 1 >= r.nbPages) break;
    }
  };
  for (const type of ['Used', 'Certified Used', 'New']) await load({ type });
  if (!found.size) await load({});
  everything = { at: Date.now(), units: [...found.values()] };
  return everything.units;
}

/* ---------- reading a unit (field names vary by site: look for each one several ways) ---------- */

function pick(h: Hit, names: string[]): unknown {
  const lower = new Map(Object.keys(h).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    const v = k ? h[k] : undefined;
    if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)) return v;
  }
  return undefined;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v.trim() || null : typeof v === 'number' ? String(v) : null);

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function absolute(u: string | null): string | null {
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('//')) return `https:${u}`;
  return `${DEALER_ORIGIN}${u.startsWith('/') ? '' : '/'}${u}`;
}

export interface Unit {
  id: string;
  title: string;
  year: string | null;
  make: string | null;
  model: string | null;
  condition: string | null;
  type: string | null;
  price: number | null;
  msrp: number | null;
  stock: string | null;
  vin: string | null;
  color: string | null;
  interior?: string | null;
  fuel?: string | null;
  transmission?: string | null;
  usage: string | null;
  location: string | null;
  image: string | null;
  /** Every photo, in the dealer's order (the first is the main one). */
  photos: string[];
  url: string | null;
  raw: Hit;
}

export function readUnit(h: Hit): Unit {
  const year = str(pick(h, ['year']));
  const make = str(pick(h, ['make']));
  const model = str(pick(h, ['model']));
  const trim = str(pick(h, ['trim']));
  const full = [model, trim].filter(Boolean).join(' ') || null;
  // The advertised (internet) price; retail/MSRP is shown next to it.
  const price = num(pick(h, ['price'])) ?? num(pick(h, ['our_price'])) ?? num(pick(h, ['internet_price']));
  const msrp = num(pick(h, ['msrp']));
  const miles = num(pick(h, ['miles']));
  const listed = pick(h, ['images']);
  const thumb = str(pick(h, ['thumbnail']));
  const photos = [...new Set([...(Array.isArray(listed) ? listed : []), thumb].filter((p): p is string => typeof p === 'string' && !!p && !/notfound/i.test(p)).map((p) => absolute(p.replace('/thumbnails/large/', '/'))!))];
  return {
    id: h.objectID,
    title: [year, make, full].filter(Boolean).join(' ') || 'Vehicle',
    year,
    make,
    model: full,
    condition: str(pick(h, ['type'])),
    type: str(pick(h, ['body', 'bodytype'])),
    price: price ?? msrp,
    msrp: msrp && price && msrp > price ? msrp : null,
    stock: str(pick(h, ['stock'])),
    vin: str(pick(h, ['vin'])),
    color: str(pick(h, ['ext_color', 'ext_color_generic'])),
    interior: str(pick(h, ['int_color'])),
    fuel: str(pick(h, ['fueltype'])),
    transmission: str(pick(h, ['transmission_description'])),
    usage: miles ? `${miles.toLocaleString('en-US')} mi` : null,
    location: str(pick(h, ['Location'])),
    image: photos[0] ?? null,
    photos,
    url: absolute(str(pick(h, ['link']))),
    raw: h,
  };
}

export function toVehicleRef(u: Unit): VehicleRef {
  return { id: u.id, title: u.title, stock: u.stock, vin: u.vin, price: u.price, image: u.image, url: u.url };
}

export const money = (n: number | null) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : 'Call for price');

/** The filters worth showing, from the facets the index returns. */
export function usefulFacets(facets: SearchResult['facets']): { name: string; label: string; values: [string, number][] }[] {
  const WANT: [RegExp, string][] = [
    [/^location$/i, 'Location'],
    [/^type$/i, 'New / used'],
    [/^make$/i, 'Make'],
    [/^model$/i, 'Model'],
    [/^body$/i, 'Body'],
    [/^year$/i, 'Year'],
  ];
  const out: { name: string; label: string; values: [string, number][] }[] = [];
  for (const [re, label] of WANT) {
    const name = Object.keys(facets).find((k) => re.test(k));
    if (!name || out.some((o) => o.label === label)) continue;
    const values = Object.entries(facets[name]).sort((a, b) => (label === 'Year' ? b[0].localeCompare(a[0]) : b[1] - a[1]));
    if (values.length > 1) out.push({ name, label, values });
  }
  return out;
}

/* ---------- REFRESH: what changed on the website since the last refresh ---------- */

/** What Torque remembers about each unit between refreshes. */
export interface SnapUnit {
  title: string;
  stock: string | null;
  price: number | null;
}
export interface InventorySnapshot {
  at: string;
  /** Which store it was taken for ('' = every store). */
  store: string;
  units: Record<string, SnapUnit>;
}
export interface InventoryChanges {
  added: Unit[];
  gone: (SnapUnit & { id: string })[];
  repriced: { unit: Unit; from: number | null; to: number | null }[];
  total: number;
}

export const snapshotOf = (units: Unit[], store: string, now = new Date()): InventorySnapshot => ({
  at: now.toISOString(),
  store,
  units: Object.fromEntries(units.map((u) => [u.id, { title: u.title, stock: u.stock, price: u.price }])),
});

/** New units, units no longer on the website (sold or moved), and price changes. */
export function diffInventory(before: InventorySnapshot | null, units: Unit[]): InventoryChanges | null {
  if (!before) return null;
  const now = new Map(units.map((u) => [u.id, u]));
  return {
    added: units.filter((u) => !before.units[u.id]),
    gone: Object.entries(before.units)
      .filter(([id]) => !now.has(id))
      .map(([id, v]) => ({ id, ...v })),
    repriced: units
      .filter((u) => before.units[u.id] && (before.units[u.id].price ?? null) !== (u.price ?? null))
      .map((u) => ({ unit: u, from: before.units[u.id].price ?? null, to: u.price ?? null })),
    total: units.length,
  };
}
