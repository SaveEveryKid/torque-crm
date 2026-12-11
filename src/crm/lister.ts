import { useEffect, useMemo, useState } from 'react';
import { kv } from '../core/storage/kv';
import type { Unit } from './inventory';
import { paymentText } from './paymentMark';
import { useStoredKey } from './store';

/**
 * LIST ON FACEBOOK MARKETPLACE, through the Torque Marketplace Lister Chrome
 * extension (a website isn't allowed to fill in facebook.com, an extension
 * is). The CRM page and the extension talk with window messages; the
 * extension opens Facebook's vehicle form, fills it, and uploads the photos
 * with the watermarks. It never publishes: you review and click Publish.
 */
export interface ListerInfo {
  version: string;
  description: string;
  location: string;
  vehicleType: string;
  maxPhotos: number;
  watermarks: { dataUrl: string; spec: { width: number; x: number; y: number; anchor: string; opacity: number } }[];
  missingWatermarks: boolean;
  /** Where the payment watermark goes (newer extensions). */
  paymentSpec?: { width: number; x: number; y: number; anchor: string; opacity: number };
  /** Units the extension has sent to Facebook (id → when, title). */
  listed?: Listed;
  /** OfferUp (extension 0.10.0 or newer): how many photos it takes, and what was sent there. */
  offerup?: { maxPhotos: number; listed?: Listed };
  /** eBay Motors (extension 0.12.0 or newer): how many photos it takes, and what was sent there. */
  ebay?: { maxPhotos: number; listed?: Listed };
}

export interface ListingUnit {
  id: string;
  title: string;
  year: string | null;
  make: string | null;
  model: string | null;
  price: number | null;
  /** As the website names it ("Stealth Gray"): the extension picks Facebook's plain color. */
  color?: string | null;
  /** The monthly payment you typed (from your grid). */
  payment: number | null;
  /** The payment watermark, drawn for this listing (PNG data URL). */
  paymentMark?: string | null;
  /** Dealer photo URLs, and "upload:N" for your own photos (uploads[N]). */
  photos: string[];
  /** Your own photos (JPEG data URLs, store logo already on). */
  uploads?: string[];
  /** The accessories and total as equipped, for the description. */
  accessories?: string;
  /** The whole description, exactly as shown in Torque (the extension types this). */
  description?: string;
  /** VIN (eBay asks). */
  vin?: string | null;
  /** Odometer miles (eBay asks; 0 on a new unit). */
  miles?: number | null;
  /** New or Used (OfferUp asks). */
  condition?: string | null;
  stock?: string | null;
}

type Reply = { source: 'torque-lister'; id: string | null; ok: boolean; error?: string; type?: string } & Partial<ListerInfo>;

let seq = 0;
function ask(type: 'PING' | 'LIST_ON_MARKETPLACE' | 'LIST_ON_OFFERUP' | 'LIST_ON_EBAY', unit?: ListingUnit, timeout = 4000): Promise<Reply> {
  const id = `m${Date.now()}-${++seq}`;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => (removeEventListener('message', on), reject(new Error('NOT_INSTALLED'))), timeout);
    const on = (e: MessageEvent) => {
      const r = e.data as Reply;
      if (e.source !== window || r?.source !== 'torque-lister' || r.id !== id) return;
      clearTimeout(t);
      removeEventListener('message', on);
      resolve(r);
    };
    addEventListener('message', on);
    window.postMessage({ source: 'torque-crm', type, id, unit }, location.origin);
  });
}

/** Is the extension installed (and what will a listing look like)? null while checking; false when it isn't. */
export function useLister(): ListerInfo | false | null {
  const [info, setInfo] = useState<ListerInfo | false | null>(null);
  useEffect(() => {
    let live = true;
    ask('PING', undefined, 2500)
      .then((r) => {
        if (r.ok && r.listed) void syncListed(r.listed);
        if (r.ok && r.offerup?.listed) void syncListed(r.offerup.listed, 'offerup');
        if (r.ok && r.ebay?.listed) void syncListed(r.ebay.listed, 'ebay');
        if (live) setInfo(r.ok ? (r as unknown as ListerInfo) : false);
      })
      .catch(() => live && setInfo(false));
    return () => void (live = false);
  }, []);
  return info;
}

/** The With Approved Credit disclosure, under any listing that shows a payment. */
export const WAC_DISCLOSURE = '*With approved credit. Estimated payment; actual rate, term, down payment and payment depend on credit approval.';

/** "Key:value,Key:value" from the dealer website (values may hold HTML and commas) → a map of plain values. */
function websiteSpecs(raw: unknown): Map<string, string> {
  const text = String(raw ?? '')
    .replace(/<\/p>\s*<p>/g, '; ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  const m = new Map<string, string>();
  for (const part of text.split(/,(?=[A-Z][A-Za-z0-9 /&().-]{1,40}:)/)) {
    const i = part.indexOf(':');
    if (i > 0) m.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return m;
}

/** A spec value, short: no metric twin "(36 cm)", no "Overall - " / "Type - ", first part only. */
const tidy = (v: string | undefined, cut = /[;]/) =>
  (v ?? '')
    .split(cut)[0]
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^(overall|type|estimated dry)\s*-\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

/**
 * THE SPECS LIST: the handful of numbers buyers ask about, straight from the
 * dealer website's spec sheet for the unit (nothing written or guessed).
 * Empty when the website has no specs for it.
 */
export function specList(u: Pick<Unit, 'raw' | 'usage' | 'condition'>): string {
  const s = websiteSpecs((u.raw as Record<string, unknown> | undefined)?.Specs);
  const lines: string[] = [];
  const add = (label: string, v: string) => v && lines.push(`• ${label}: ${v}`);
  add('Engine', [tidy(s.get('Displacement')), tidy(s.get('Horsepower'))].filter(Boolean).join(', '));
  const seats = /(\d+)\s*(?:-\s*)?person/i.exec(s.get('Seating') ?? '')?.[1];
  add('Seats', seats ?? '');
  add('Drive', tidy(s.get('Drive System'), /[;,]/) || tidy(s.get('Drive'), /[;,]/));
  if (/\bEPS\b|power steering/i.test(s.get('Steering') ?? '')) lines.push('• Power steering (EPS)');
  add('Towing', tidy(s.get('Towing Capacity')));
  add('Cargo box', tidy(s.get('Cargo Box Capacity')));
  add('Ground clearance', tidy(s.get('Ground Clearance')));
  add('Width', tidy(s.get('Width')));
  add('Fuel', tidy(s.get('Fuel Capacity')));
  if (u.usage && !/new/i.test(u.condition ?? '')) add('Usage', u.usage);
  return lines.length ? ['Specs:', ...lines].join('\n') : '';
}

/**
 * The Marketplace description. Less is more: buyers only see the first two
 * lines before "See more", so those carry the hook; then just the facts.
 *
 *   NO DEALER FEES · Est. monthly payments of $119* · In stock in Florence   ← the hook
 *   Message me for out-the-door price.
 *
 *   Equipped with: • …  💰 Base unit  💰 Accessories  Total equipped price   ← accessories
 *
 *   Specs: • Engine: 999 cc, 82 hp  • Seats: 6 …                             ← from the website
 *
 *   Byron Green · Shoals Outdoor Sports
 *
 *   *With approved credit. Estimated payment; …   ← the WAC disclosure (only with a payment)
 *
 * No blurb. Parts with nothing to say are left out (no payment: no payment in
 * the hook and no disclosure).
 */
export function listingDescription(payment: number | null, accessories: string, name = 'Byron Green', specs = '', store: string | null = null): string {
  const town = /tuscumbia/i.test(store ?? '') ? 'Tuscumbia' : 'Florence';
  const hook = ['NO DEALER FEES', ...(payment && payment > 0 ? [`Est. monthly payments of ${paymentText(payment)}*`] : []), `In stock in ${town}`].join(' · ');
  const parts: string[] = [`${hook}\nMessage me for out-the-door price.`];
  if (accessories.trim()) parts.push(accessories.trim());
  if (specs.trim()) parts.push(specs.trim());
  parts.push(`${name.trim() || 'Byron Green'} · Shoals Outdoor Sports`);
  if (payment && payment > 0) parts.push(WAC_DISCLOSURE);
  return parts.join('\n\n');
}

/** The listing description for a unit (same as the extension: payment filled in, or that line left out). */
export function describe(template: string, payment: number | null, accessories = ''): string {
  // "NO DEALER FEES!" (even if the extension's template still says NO HIDDEN FEES).
  let lines = template.split('\n').map((l) => (/no hidden fees/i.test(l) ? '✅️ NO DEALER FEES! ✅️' : l));
  if (!payment || payment <= 0) lines = lines.filter((l) => !l.includes('{payment}'));
  const block = accessories.trim();
  let at = lines.indexOf('{accessories}');
  // A template without the accessories spot (older extension): they go where
  // "Optional accessories…" was (or at the end), never left out.
  const optional = lines.findIndex((l) => /^optional accessories/i.test(l.trim()));
  if (block && at < 0) {
    at = optional >= 0 ? optional : lines.length;
    lines.splice(at, 0, '{accessories}', '');
  }
  // "Optional accessories not included in pricing…" is no longer used (even if an older extension's template still has it).
  const drop = lines.findIndex((l) => /^optional accessories/i.test(l.trim()));
  if (drop >= 0) lines.splice(drop, lines[drop + 1] === '' ? 2 : 1);
  at = lines.indexOf('{accessories}');
  if (!block && at >= 0) lines.splice(at, lines[at + 1] === '' ? 2 : 1);
  return lines
    .join('\n')
    .replace('{payment}', payment && payment > 0 ? `${paymentText(payment)}/mo` : '')
    .replace('{accessories}', () => block);
}

/** The payment you last typed for each unit (so listing again starts with it). */
export type Payments = Record<string, number>;
export const usePayments = () => useStoredKey<Payments>('marketplacePayments', {});
export async function rememberPayment(id: string, payment: number): Promise<void> {
  const m = ((await kv.get('marketplacePayments')).marketplacePayments as Payments | undefined) ?? {};
  if (m[id] !== payment) await kv.set({ marketplacePayments: { ...m, [id]: payment } });
}

/** The oldest Torque Marketplace Lister that does everything this CRM asks (description as written, Year and Florence picked for you; 0.17.0 also posts to Instagram when you publish). */
export const MIN_EXTENSION = '0.17.0';

/** Is version a older than b ("0.8.0" < "0.9.0" < "0.10.0")? */
export function olderThan(a: string | undefined, b: string): boolean {
  const pa = String(a ?? '0').split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/** Miles on the odometer (0 for a new unit with none recorded), for eBay. */
export function milesOf(u: Pick<Unit, 'usage' | 'condition'>): number | null {
  const m = /([\d,]+)\s*mi/.exec(u.usage ?? '');
  if (m) return Number(m[1].replace(/,/g, ''));
  return /new/i.test(u.condition ?? '') ? 0 : null;
}

export function toListing(u: Unit, photos: string[], payment: number | null, paymentMark: string | null, accessories = '', description = ''): ListingUnit {
  const uploads: string[] = [];
  const refs = photos.map((p) => (p.startsWith('data:') ? `upload:${uploads.push(p) - 1}` : p));
  return { id: u.id, title: u.title, year: u.year, make: u.make, model: u.model, price: u.price, color: u.color, payment, paymentMark, photos: refs, uploads, accessories, condition: u.condition, stock: u.stock, vin: u.vin, miles: milesOf(u), ...(description ? { description } : {}) };
}

export async function listOnMarketplace(u: ListingUnit): Promise<void> {
  const r = await ask('LIST_ON_MARKETPLACE', u, 20000).catch((e: Error) => {
    throw new Error(e.message === 'NOT_INSTALLED' ? 'The Torque Marketplace Lister extension isn’t answering. Is it installed and turned on?' : e.message);
  });
  if (!r.ok) throw new Error(r.error || 'The extension couldn’t start the listing.');
  await markListed(u.id, u.title);
}

/**
 * LIST ON OFFERUP, through the same extension (0.10.0 or newer). It opens
 * OfferUp, opens its Post an item form and fills it: watermarked photos, title,
 * description, price, New or Used, the Vehicles category and Florence as the
 * location. You check it and click Post item yourself.
 */
export const MIN_EXTENSION_OFFERUP = '0.16.0';

export async function listOnOfferUp(u: ListingUnit): Promise<void> {
  const r = await ask('LIST_ON_OFFERUP', u, 20000).catch((e: Error) => {
    throw new Error(e.message === 'NOT_INSTALLED' ? 'The Torque Marketplace Lister extension isn’t answering. Is it installed and turned on?' : e.message);
  });
  if (!r.ok) throw new Error(/Unknown message/i.test(r.error ?? '') ? 'Your Torque Marketplace Lister is too old for OfferUp. Update it (see below).' : r.error || 'The extension couldn’t start the listing.');
  await markListed(u.id, u.title, false, 'offerup');
}

/**
 * LIST ON EBAY MOTORS (a local classified ad from your own eBay account),
 * through the same extension (0.12.0 or newer). It opens eBay's "What are you
 * selling?" page and types the title; you pick the category and condition;
 * then it fills the listing form: photos, title, VIN, year, make, model,
 * mileage, price, ZIP, description and the Classified ad format. You click List.
 */
export const MIN_EXTENSION_EBAY = '0.16.0';

export async function listOnEbay(u: ListingUnit): Promise<void> {
  const r = await ask('LIST_ON_EBAY', u, 20000).catch((e: Error) => {
    throw new Error(e.message === 'NOT_INSTALLED' ? 'The Torque Marketplace Lister extension isn’t answering. Is it installed and turned on?' : e.message);
  });
  if (!r.ok) throw new Error(/Unknown message/i.test(r.error ?? '') ? 'Your Torque Marketplace Lister is too old for eBay. Update it (see below).' : r.error || 'The extension couldn’t start the listing.');
  await markListed(u.id, u.title, false, 'ebay');
}

/** Where a unit has been sent: Facebook Marketplace, OfferUp or eBay (each remembered on its own). */
export type Site = 'facebook' | 'offerup' | 'ebay';
const LISTED_KEY: Record<Site, string> = { facebook: 'marketplace', offerup: 'offerup', ebay: 'ebayListed' };

/** Units sent to Marketplace: when, and the title then. `off` = you marked it not listed. */
export type Listed = Record<string, { at: string; title: string; off?: boolean }>;

const readListed = async (site: Site = 'facebook') => ((await kv.get(LISTED_KEY[site]))[LISTED_KEY[site]] as Listed | undefined) ?? {};

/** Mark a unit listed (or, with off, not listed) on Marketplace or OfferUp. */
export async function markListed(id: string, title: string, off = false, site: Site = 'facebook'): Promise<void> {
  const m = await readListed(site);
  await kv.set({ [LISTED_KEY[site]]: { ...m, [id]: { at: new Date().toISOString(), title, ...(off ? { off: true } : {}) } } });
}

/**
 * The extension's own record of what it sent to Facebook, merged in (so a unit
 * is marked Listed even if the CRM missed the extension's reply). Only newer
 * listings count, so a unit you marked "not listed" stays that way until you
 * list it again.
 */
export function mergeListed(ours: Listed, theirs: Listed): Listed | null {
  let out: Listed | null = null;
  for (const [id, v] of Object.entries(theirs)) {
    if (!v || typeof v.at !== 'string') continue;
    const have = ours[id];
    if (have && have.at >= v.at) continue;
    out = out ?? { ...ours };
    out[id] = { at: v.at, title: String(v.title ?? '') };
  }
  return out;
}

export async function syncListed(theirs: Listed, site: Site = 'facebook'): Promise<void> {
  const merged = mergeListed(await readListed(site), theirs);
  if (merged) await kv.set({ [LISTED_KEY[site]]: merged });
}

/** Units on Marketplace or OfferUp (marked listed, not unmarked). */
export function useListed(site: Site = 'facebook'): Listed {
  const all = useStoredKey<Listed>(LISTED_KEY[site], {});
  return useMemo(() => Object.fromEntries(Object.entries(all).filter(([, v]) => !v.off)), [all]);
}
