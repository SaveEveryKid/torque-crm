import type { VehicleRef } from './types';

/**
 * INVENTORY from Singing River Toyota's website (read-only). Every vehicle is
 * loaded through Torque's server (worker/dealer.ts), then searched, filtered
 * and sorted right here.
 */
export type Hit = Record<string, unknown> & { objectID: string };

export interface SearchResult {
  units: Unit[];
  nbHits: number;
  page: number;
  nbPages: number;
  facets: Record<string, Record<string, number>>;
}

export interface SearchParams {
  query: string;
  page: number;
  /** One of SORTS ('' = newest arrivals first). */
  index: string;
  filters: Record<string, string>;
  /** Default 24 (a page of cards). */
  perPage?: number;
}

export const HOME_STORE = 'Singing River Toyota';
/** On the site, but not Byron's to sell: Steve Rayman Chevrolet. Left out everywhere (list, search, finder, lister). */
export const isMine = (u: Pick<Unit, 'location'>) => !/steve rayman/i.test(u.location ?? '');
const last = Number.MAX_SAFE_INTEGER;
const milesOf = (u: Unit) => Number((u.usage ?? '').replace(/\D/g, '')) || 0;
export const SORTS: { indexName: string; label: string; by: (a: Unit, b: Unit) => number }[] = [
  { indexName: '', label: 'Newest arrivals', by: (a, b) => (b.arrived ?? '').localeCompare(a.arrived ?? '') },
  { indexName: 'low', label: 'Price: low to high', by: (a, b) => (a.price ?? last) - (b.price ?? last) },
  { indexName: 'high', label: 'Price: high to low', by: (a, b) => (b.price ?? 0) - (a.price ?? 0) },
  { indexName: 'miles', label: 'Miles: low to high', by: (a, b) => milesOf(a) - milesOf(b) },
];

/** What can be filtered on. */
const FACETS: { name: string; label: string; of: (u: Unit) => string | null }[] = [
  { name: 'location', label: 'Location', of: (u) => u.location },
  { name: 'condition', label: 'New / used', of: (u) => u.condition },
  { name: 'make', label: 'Make', of: (u) => u.make },
  { name: 'body', label: 'Body', of: (u) => u.type },
  { name: 'year', label: 'Year', of: (u) => u.year },
];

/** Search, filter and sort: every word typed has to be somewhere in the vehicle. */
export function findUnits(all: Unit[], p: SearchParams): SearchResult {
  const words = p.query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = all
    .filter((u) => {
      if (FACETS.some((f) => p.filters[f.name] && f.of(u) !== p.filters[f.name])) return false;
      if (!words.length) return true;
      const hay = [u.title, u.type, u.condition, u.color, u.stock, u.vin].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((SORTS.find((s) => s.indexName === p.index) ?? SORTS[0]).by);
  const facets: SearchResult['facets'] = {};
  for (const f of FACETS) {
    facets[f.name] = {};
    for (const u of found) {
      const v = f.of(u);
      if (v) facets[f.name][v] = (facets[f.name][v] ?? 0) + 1;
    }
  }
  const perPage = p.perPage ?? 24;
  const nbPages = Math.max(1, Math.ceil(found.length / perPage));
  const page = Math.min(p.page, nbPages - 1);
  return { units: found.slice(page * perPage, (page + 1) * perPage), nbHits: found.length, page, nbPages, facets };
}

export const searchInventory = async (p: SearchParams): Promise<SearchResult> => findUnits(await allUnits(), p);
/** Every vehicle matching a search, on one page. */
export const searchAll = async (p: Omit<SearchParams, 'page' | 'perPage'>): Promise<SearchResult> => findUnits(await allUnits(), { ...p, page: 0, perPage: last });

/** A search narrowed to units on (or not yet on) Facebook Marketplace, a page at a time. */
export function onFacebook(all: SearchResult, listed: Record<string, unknown>, want: 'not' | 'listed', page: number, perPage = 24): SearchResult {
  return onSites(all, [{ listed, want }], page, perPage);
}

/**
 * A search narrowed by where units are listed: Facebook Marketplace, OfferUp,
 * or both at once (a unit must pass every filter that isn't "all").
 */
export function onSites(all: SearchResult, sites: { listed: Record<string, unknown>; want: 'all' | 'not' | 'listed' }[], page: number, perPage = 24): SearchResult {
  const units = all.units.filter((u) => sites.every((s) => s.want === 'all' || (s.want === 'listed') === !!s.listed[u.id]));
  const nbPages = Math.max(1, Math.ceil(units.length / perPage));
  const at = Math.min(page, nbPages - 1);
  return { ...all, units: units.slice(at * perPage, (at + 1) * perPage), nbHits: units.length, page: at, nbPages };
}

/** Everything on the site, kept for 15 minutes (asked for once, even if two screens want it together). */
let everything: { at: number; units: Promise<Unit[]> } | null = null;
export function allUnits(fresh = false): Promise<Unit[]> {
  if (!fresh && everything && Date.now() - everything.at < 15 * 60_000) return everything.units;
  const units = loadEverything();
  const mine = { at: Date.now(), units };
  everything = mine;
  // A failed load isn't kept.
  units.catch(() => everything === mine && (everything = null));
  return units;
}

type Page = { data?: { listings?: Record<string, unknown>[] }; meta?: { pagination?: { total_pages?: number } }; error?: string };
async function loadPage(page: number): Promise<Page> {
  const res = await fetch(`/dealer/vehicles?page=${page}`).catch(() => {
    throw new Error("Couldn't reach Torque's server. Check your internet and try again.");
  });
  const body = (await res.json().catch(() => ({}))) as Page;
  if (!res.ok || !Array.isArray(body.data?.listings)) throw new Error(body.error || `Inventory didn't load (${res.status}).`);
  return body;
}

async function loadEverything(): Promise<Unit[]> {
  const first = await loadPage(1);
  const pages = Math.min(first.meta?.pagination?.total_pages ?? 1, 20);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => loadPage(i + 2)));
  const found = new Map<string, Unit>();
  for (const p of [first, ...rest]) for (const l of p.data!.listings!) {
    const u = readUnit(l);
    if (isMine(u)) found.set(u.id, u);
  }
  return [...found.values()];
}

/* ---------- reading a vehicle ---------- */

const str = (v: unknown): string | null => (typeof v === 'string' ? v.trim() || null : typeof v === 'number' ? String(v) : null);

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

const part = (l: Record<string, unknown>, k: string) => (l[k] && typeof l[k] === 'object' ? (l[k] as Record<string, unknown>) : {});

/** One plain body type. New Toyotas often carry their trim there ("LIMITED CREWMAX 5.5"), so the model decides. */
export function bodyOf(body: string | null, model: string | null): string | null {
  const b = body ?? '';
  const m = model ?? '';
  if (/truck|pickup|\bcab\b|crewmax/i.test(b) || /^(tacoma|tundra)/i.test(m)) return 'Truck';
  if (/^(sienna|odyssey|pacifica|carnival|grand caravan|voyager|sedona)/i.test(m)) return 'Minivan';
  if (/\bvans?\b/i.test(b)) return 'Van';
  if (/suv|sport utility|crossover/i.test(b) || /^(rav4|highlander|grand highlander|4runner|sequoia|land cruiser|venza|bz|c-hr|corolla cross|crown signia|woodland)/i.test(m)) return 'SUV';
  if (/coupe/i.test(b)) return 'Coupe';
  if (/convertible/i.test(b)) return 'Convertible';
  if (/\bcars?\b|sedan|compact|hatch|wagon/i.test(b) || /^(camry|corolla|prius|crown|gr|supra|mirai|avalon)/i.test(m)) return 'Car';
  return body;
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
  /** When it came in (for sorting). */
  arrived?: string | null;
  /** The site has it marked sale pending. */
  pending?: boolean;
  location: string | null;
  image: string | null;
  /** Every photo, in the dealer's order (the first is the main one). */
  photos: string[];
  url: string | null;
  raw: Hit;
}

export function readUnit(l: Record<string, unknown>): Unit {
  const [styles, mechanical, pricing] = [part(l, 'styles'), part(l, 'mechanical'), part(l, 'pricing')];
  const year = str(l.year);
  const make = str(l.make);
  const model = str(l.model);
  const full = [model, str(l.trim)].filter(Boolean).join(' ') || null;
  // The advertised (internet) price; 0 means the site says to call. Retail/MSRP is shown next to it.
  const price = num(pricing.our_price) ?? num(pricing.price);
  const msrp = num(pricing.msrp);
  const miles = num(l.mileage);
  const images = part(l, 'media').images;
  const photos = [...new Set((Array.isArray(images) ? images : []).filter((p): p is string => typeof p === 'string' && /^https:/.test(p)))];
  const vin = str(l.vin);
  const stock = str(l.stock);
  return {
    id: vin ?? stock ?? String(l.objectID ?? ''),
    title: [year, make, full].filter(Boolean).join(' ') || 'Vehicle',
    year,
    make,
    model: full,
    condition: str(l.type),
    type: bodyOf(str(part(l, 'body_details').type), model),
    price,
    msrp: msrp && price && msrp > price ? msrp : null,
    stock,
    vin,
    color: str(styles.exterior_color),
    interior: str(styles.interior_color),
    fuel: str(mechanical.fuel_type),
    transmission: str(mechanical.transmission),
    usage: miles && !/^new$/i.test(str(l.type) ?? '') ? `${miles.toLocaleString('en-US')} mi` : null,
    // New ones come with no location: the only new cars on this site are this store's.
    location: str(part(l, 'dealer').location) ?? HOME_STORE,
    arrived: str(l.date_in_stock),
    pending: l.status === 'pend-sale',
    image: photos[0] ?? null,
    photos,
    url: str(l.vdp_url),
    raw: { ...l, objectID: vin ?? stock ?? '' },
  };
}

export function toVehicleRef(u: Unit): VehicleRef {
  return { id: u.id, title: u.title, stock: u.stock, vin: u.vin, price: u.price, image: u.image, url: u.url };
}

export const money = (n: number | null) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : 'Call for price');

/** The filters worth showing: the ones with a choice to make. */
export function usefulFacets(facets: SearchResult['facets'], chosen: Record<string, string> = {}): { name: string; label: string; values: [string, number][] }[] {
  return FACETS.map(({ name, label }) => ({
    name,
    label,
    values: Object.entries(facets[name] ?? {}).sort((a, b) => (name === 'year' ? b[0].localeCompare(a[0]) : b[1] - a[1])) as [string, number][],
  })).filter((f) => f.values.length > 1 || !!chosen[f.name]);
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
