import { useCallback, useEffect, useState } from 'react';
import { findDuplicate, fitInside, IG_MAX_PHOTOS, igFrame } from '../../worker/igRules';
import { matchUnit } from './chatLeads';
import { allUnits, type Unit } from './inventory';
import { getSettings } from './store';

/**
 * INSTAGRAM CROSS-POSTING (@ridewithbyron). The extension hands this page a
 * listing (through content/crm-bridge.js), and this page:
 *  - pads every photo to one shape Instagram allows (4:5 to 1.91:1), adding
 *    white space and never cropping, so the watermarks are never cut off;
 *  - sends the photos and the Marketplace description to Torque's server,
 *    which builds the caption (5 hashtags) and posts through Instagram's
 *    official API (worker/instagram.ts).
 * A listing you just published on Facebook goes straight away; listings you
 * copy wait their turn on the server (20 minutes apart, 15 a day), even with
 * every tab closed.
 */

export type IgPostStatus = 'uploading' | 'queued' | 'working' | 'published' | 'failed';

export interface IgPost {
  id: string;
  created: number;
  source: 'publish' | 'copy';
  status: IgPostStatus;
  title: string | null;
  caption: string;
  fbListingId: string | null;
  unitId: string | null;
  stock: string | null;
  photos: number;
  permalink: string | null;
  posted: number | null;
  error: string | null;
  note: string | null;
}

export interface IgStatus {
  configured: boolean;
  missing: string[];
  connected?: boolean;
  username?: string | null;
  error?: string | null;
  tokenExpires?: number | null;
  tokenRefreshed?: number | null;
  refreshError?: string | null;
  nextCopyAt?: number;
  posts: IgPost[];
}

/** A listing from the extension. Photos are base64 (any image type; JPEG from Facebook). */
export interface IgListing {
  source: 'publish' | 'copy';
  title: string;
  description: string;
  fbListingId?: string | null;
  unitId?: string | null;
  stock?: string | null;
  photos: { base64: string; mime?: string }[];
}

export interface IgSendResult {
  /** Already on Instagram (or queued): nothing new was sent. */
  duplicate: boolean;
  post: IgPost;
}

async function api<T>(method: string, path: string, body?: unknown, raw?: string): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: raw !== undefined ? { 'Content-Type': 'text/plain' } : body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const out = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(out.error || `Torque's server answered ${res.status}.`);
  return out;
}

/** check: ask Instagram again now (instead of the last answer, kept up to 10 minutes). */
export const loadIgStatus = (check = false) => api<IgStatus>('GET', check ? '/api/ig?check=1' : '/api/ig');
export const retryIgPost = (id: string) => api<{ post: IgPost }>('POST', `/api/ig/posts/${id}/retry`);
export const removeIgPost = (id: string) => api<{ ok: true }>('DELETE', `/api/ig/posts/${id}`);

/* ---------- photos: one shape, padded ---------- */

/** Instagram (through D1) takes JPEGs of up to ~1.4 MB here. */
const MAX_JPEG = 1_400_000;

function toBlob(b64: string, mime = 'image/jpeg'): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => no(new Error('Couldn’t read a photo.'));
    r.readAsDataURL(blob);
  });
}

const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('Couldn’t make the photo.'))), 'image/jpeg', quality));

/**
 * Every photo padded to the first photo's shape (kept inside 4:5 to
 * 1.91:1, at most 1440 wide), white around the edges, never cropped.
 * Returns base64 JPEGs.
 */
export async function padPhotos(photos: Blob[]): Promise<string[]> {
  const bitmaps = await Promise.all(photos.map((p) => createImageBitmap(p)));
  const frame = igFrame(bitmaps[0].width, bitmaps[0].height);
  const out: string[] = [];
  for (const bmp of bitmaps) {
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, frame.width, frame.height);
    const at = fitInside(bmp.width, bmp.height, frame.width, frame.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, at.x, at.y, at.width, at.height);
    bmp.close();
    let q = 0.92;
    let blob = await jpeg(canvas, q);
    while (blob.size > MAX_JPEG && q > 0.5) blob = await jpeg(canvas, (q -= 0.08));
    out.push(await base64Of(blob));
  }
  return out;
}

/* ---------- sending ---------- */

/** The inventory unit a Facebook title is about (for the duplicate check by unit and stock number). */
async function unitFor(title: string): Promise<Unit | null> {
  if (!title.trim()) return null;
  try {
    const s = await getSettings();
    const units = await Promise.race([allUnits(s.inventoryPage), new Promise<Unit[]>((_, no) => setTimeout(() => no(new Error('slow')), 12000))]);
    return matchUnit(title, units);
  } catch {
    return null;
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends a listing to Torque's server. A listing you just published on
 * Facebook is posted right away (this waits up to ~2½ minutes for it); a
 * copied one is queued. Skipped when it's already on Instagram.
 */
export async function sendToInstagram(l: IgListing): Promise<IgSendResult> {
  const photos = l.photos.slice(0, IG_MAX_PHOTOS);
  if (!photos.length) throw new Error('No photos to post.');
  let unitId = l.unitId ?? null;
  let stock = l.stock ?? null;
  if (!unitId && !stock) {
    const u = await unitFor(l.title);
    unitId = u?.id ?? null;
    stock = u?.stock ?? null;
  }
  const meta = { source: l.source, title: l.title, description: l.description, fbListingId: l.fbListingId ?? null, unitId, stock, photos: photos.length };
  // Copies: check before the work of padding the photos (the server checks again).
  if (l.source === 'copy') {
    const dup = findDuplicate(meta, (await loadIgStatus()).posts);
    if (dup) return { duplicate: true, post: dup };
  }
  const padded = await padPhotos(photos.map((p) => toBlob(p.base64, p.mime)));
  const made = await api<{ post?: IgPost; duplicate?: IgPost }>('POST', '/api/ig/posts', meta);
  if (made.duplicate) return { duplicate: true, post: made.duplicate };
  const id = made.post!.id;
  for (let i = 0; i < padded.length; i++) await api('PUT', `/api/ig/posts/${id}/photos/${i}`, undefined, padded[i]);
  let post = (await api<{ post: IgPost }>('POST', `/api/ig/posts/${id}/ready`)).post;
  if (l.source === 'publish') {
    const until = Date.now() + 150_000;
    while (Date.now() < until && (post.status === 'queued' || post.status === 'working')) {
      post = (await api<{ post: IgPost }>('POST', `/api/ig/posts/${id}/advance`)).post;
      if (post.status === 'queued' || post.status === 'working') await wait(5000);
    }
  }
  return { duplicate: false, post };
}

/* ---------- the extension's requests ---------- */

type BridgeRequest =
  | { type: 'IG_POST' | 'IG_QUEUE'; listing: IgListing }
  | { type: 'IG_CHECK'; fbListingIds: string[] };

async function handle(m: BridgeRequest): Promise<unknown> {
  if (m.type === 'IG_CHECK') return api<{ posted: string[] }>('POST', '/api/ig/check', { fbListingIds: m.fbListingIds });
  const l = m.listing;
  if (!l || !Array.isArray(l.photos)) throw new Error('Nothing to post.');
  return sendToInstagram({ ...l, source: m.type === 'IG_POST' ? 'publish' : 'copy' });
}

/** Runs once in the app: answers the extension's Instagram requests (IG_POST, IG_QUEUE, IG_CHECK). */
export function useInstagramBridge(onDone?: () => void) {
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as { source?: string; type?: string; id?: string } & BridgeRequest;
      if (e.source !== window || e.origin !== location.origin || m?.source !== 'torque-lister' || !m.id) return;
      if (m.type !== 'IG_POST' && m.type !== 'IG_QUEUE' && m.type !== 'IG_CHECK') return;
      const reply = (body: object) => window.postMessage({ source: 'torque-crm', type: 'IG_RESULT', id: m.id, ...body }, location.origin);
      handle(m)
        .then((result) => (reply({ ok: true, result }), onDone?.()))
        .catch((err: Error) => reply({ ok: false, error: err.message }));
    };
    addEventListener('message', on);
    window.postMessage({ source: 'torque-crm', type: 'CHAT_READY' }, location.origin);
    return () => removeEventListener('message', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/* ---------- for the Settings and Inventory pages ---------- */

let cached: IgStatus | null = null;
const listeners = new Set<(s: IgStatus | null) => void>();

/** Instagram's status, refreshed every minute while the page is open. */
export function useIgStatus(): { status: IgStatus | null; error: string | null; reload: (check?: boolean) => Promise<void> } {
  const [status, setStatus] = useState<IgStatus | null>(cached);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async (check = false) => {
    try {
      cached = await loadIgStatus(check);
      setError(null);
      listeners.forEach((f) => f(cached));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    listeners.add(setStatus);
    void reload();
    const t = setInterval(() => document.visibilityState === 'visible' && void reload(), 60_000);
    return () => {
      listeners.delete(setStatus);
      clearInterval(t);
    };
  }, [reload]);
  return { status, error, reload };
}

/** This unit's Instagram posts (by unit or stock number), newest first. */
export function postsForUnit(posts: IgPost[], unit: Pick<Unit, 'id' | 'stock'>): IgPost[] {
  const stock = (s: string | null) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return posts.filter((p) => p.unitId === unit.id || (stock(unit.stock) && stock(p.stock) === stock(unit.stock)));
}

/** Warnings worth showing: the token couldn't be refreshed, or runs out soon. */
export function igWarnings(s: IgStatus | null, now = Date.now()): string[] {
  if (!s?.configured) return [];
  const out: string[] = [];
  if (s.error) out.push(`Instagram didn’t accept the token: ${s.error}`);
  if (s.refreshError) out.push(`Torque couldn’t refresh your Instagram token: ${s.refreshError}`);
  if (s.tokenExpires && s.tokenExpires - now < 14 * 86_400_000)
    out.push(`Your Instagram token runs out ${new Date(s.tokenExpires).toLocaleDateString()}. If it isn’t refreshed by then, make a new one and update IG_ACCESS_TOKEN in Cloudflare (see the README).`);
  return out;
}
