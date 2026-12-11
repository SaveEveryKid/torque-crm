import { json, type Env } from './env';
import { buildCaption, DAY, findDuplicate, IG_MAX_PHOTOS, MINUTE, nextCopyAt } from './igRules';

/**
 * INSTAGRAM (@ridewithbyron), through Meta's official Instagram API with
 * Instagram Login (graph.instagram.com). Torque never logs in to Instagram
 * as you: it uses the long-lived token you add as a Cloudflare secret.
 *
 *   GET    /api/ig                     connected? what's posted, queued, failed
 *   POST   /api/ig/check               which Facebook listings are already on Instagram
 *   POST   /api/ig/posts               a new post (refused if the listing is already on Instagram)
 *   PUT    /api/ig/posts/:id/photos/:n one photo (base64 JPEG, already padded to Instagram's shape)
 *   POST   /api/ig/posts/:id/ready     all photos are in: queue it
 *   POST   /api/ig/posts/:id/advance   post it now (a listing you just published on Facebook)
 *   POST   /api/ig/posts/:id/retry     try a failed post again
 *   DELETE /api/ig/posts/:id           take a queued or failed post out
 *   GET    /ig/media/<random>.jpg      a photo, public only while Instagram downloads it (24 hours at most)
 *
 * Every 5 minutes (the cron in wrangler.jsonc) igTick posts the next copied
 * listing when the spacing allows (20 minutes apart, 15 a day), finishes
 * anything still on its way, deletes photos that are done with, and
 * refreshes the token about once a week (it lasts 60 days).
 *
 * Posting takes three calls: a container per photo (is_carousel_item), a
 * CAROUSEL container with the caption (one photo: a plain image container),
 * then media_publish once its status_code is FINISHED. Photos are kept in D1
 * as base64 text (a D1 BLOB comes back as an array of numbers, too slow to
 * turn back into bytes on the free plan's 10 ms).
 */

export const IG_API = 'https://graph.instagram.com/v27.0';
/**
 * A Facebook-style token (starts "EAA": a system user's, or from Facebook
 * Login) works on graph.facebook.com instead, the same calls on the same
 * Instagram user ID. Torque picks the address from the token. These tokens
 * aren't refreshed here (a system user's doesn't run out).
 */
export const FB_API = 'https://graph.facebook.com/v27.0';
export const isFacebookToken = (token: string) => token.trim().startsWith('EAA');
export const apiFor = (token: string) => (isFacebookToken(token) ? FB_API : IG_API);
const REFRESH_URL = 'https://graph.instagram.com/refresh_access_token';
/** Refresh the token when it's a week old (it lasts 60 days; it must be at least a day old). */
const REFRESH_AFTER = 7 * DAY;
const REFRESH_RETRY = 6 * 60 * MINUTE;
/** The longest a photo stays in D1 once it's been posted or given up on. */
const KEEP_FAILED = DAY;
/** Each photo: base64 of a JPEG of at most ~1.4 MB (a D1 row holds 2 MB). */
const MAX_PHOTO_B64 = 1_950_000;

export type IgStatus = 'uploading' | 'queued' | 'working' | 'published' | 'failed';
export type IgSource = 'publish' | 'copy';

export interface IgPostRow {
  id: string;
  created: number;
  source: IgSource;
  status: IgStatus;
  title: string | null;
  caption: string;
  fb_listing_id: string | null;
  unit_id: string | null;
  stock: string | null;
  photos: number;
  children: string | null;
  container: string | null;
  started: number | null;
  public_until: number | null;
  checked: number | null;
  lease: number | null;
  media_id: string | null;
  permalink: string | null;
  posted: number | null;
  ended: number | null;
  error: string | null;
  note: string | null;
}

/** What the Torque page gets for each post. */
export interface IgPostView {
  id: string;
  created: number;
  source: IgSource;
  status: IgStatus;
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

export const view = (r: IgPostRow): IgPostView => ({
  id: r.id,
  created: r.created,
  source: r.source,
  status: r.status,
  title: r.title,
  caption: r.caption,
  fbListingId: r.fb_listing_id,
  unitId: r.unit_id,
  stock: r.stock,
  photos: r.photos,
  permalink: r.permalink,
  posted: r.posted,
  error: r.error,
  note: r.note,
});

/* ---------- tables ---------- */

let ready = false;
export async function igInit(db: D1Database) {
  if (ready) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS ig_posts (id TEXT PRIMARY KEY, created INTEGER NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
        title TEXT, caption TEXT NOT NULL, fb_listing_id TEXT, unit_id TEXT, stock TEXT, photos INTEGER NOT NULL,
        children TEXT, container TEXT, started INTEGER, public_until INTEGER, checked INTEGER, lease INTEGER,
        media_id TEXT, permalink TEXT, posted INTEGER, ended INTEGER, error TEXT, note TEXT)`,
    ),
    db.prepare('CREATE INDEX IF NOT EXISTS ig_posts_status ON ig_posts (status)'),
    db.prepare('CREATE TABLE IF NOT EXISTS ig_media (token TEXT PRIMARY KEY, post_id TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS ig_media_post ON ig_media (post_id, idx)'),
    db.prepare('CREATE TABLE IF NOT EXISTS ig_state (k TEXT PRIMARY KEY, v TEXT)'),
  ]);
  ready = true;
}

async function getState(db: D1Database): Promise<Record<string, string>> {
  const rows = (await db.prepare('SELECT k, v FROM ig_state').all<{ k: string; v: string | null }>()).results;
  return Object.fromEntries(rows.map((r) => [r.k, r.v ?? '']));
}

async function setState(db: D1Database, values: Record<string, string | number>) {
  await db.batch(Object.entries(values).map(([k, v]) => db.prepare('INSERT INTO ig_state (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v))));
}

const postById = (db: D1Database, id: string) => db.prepare('SELECT * FROM ig_posts WHERE id = ?1').bind(id).first<IgPostRow>();

function randomHex(bytes: number) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(text: string) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromBase64(b64: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (native) return native(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------- the token ---------- */

export const igConfigured = (env: Env) => Boolean(env.IG_ACCESS_TOKEN?.trim() && env.IG_USER_ID?.trim());

/**
 * The token to use: the copy in D1 (kept fresh by the cron). When you put a
 * new IG_ACCESS_TOKEN in Cloudflare, it replaces the copy.
 */
async function igToken(env: Env, now: number): Promise<string> {
  const secret = env.IG_ACCESS_TOKEN!.trim();
  const st = await getState(env.DB);
  const hash = await sha256(secret);
  if (st.secret_hash === hash && st.token) return st.token;
  await setState(env.DB, { token: secret, secret_hash: hash, token_at: now, expires: isFacebookToken(secret) ? '' : now + 60 * DAY, refresh_error: '', refresh_tried: 0 });
  return secret;
}

/** Refresh the long-lived token once it's a week old (another 60 days from today). */
export async function maybeRefresh(env: Env, now: number, force = false): Promise<void> {
  const token = await igToken(env, now);
  const st = await getState(env.DB);
  if (isFacebookToken(token)) {
    // Not an Instagram-Login token: nothing to refresh, and it has no 60-day expiry.
    if (st.refresh_error || st.expires) await setState(env.DB, { refresh_error: '', expires: '' });
    return;
  }
  if (!force && now - Number(st.token_at || now) < REFRESH_AFTER) return;
  if (!force && now - Number(st.refresh_tried || 0) < REFRESH_RETRY) return;
  try {
    const res = await fetch(`${REFRESH_URL}?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: { message?: string } };
    if (!res.ok || !body.access_token) throw new Error(body.error?.message ?? `Instagram answered ${res.status}.`);
    await setState(env.DB, { token: body.access_token, token_at: now, expires: now + (Number(body.expires_in) || 60 * 86_400) * 1000, refresh_error: '', refresh_tried: now });
  } catch (e) {
    await setState(env.DB, { refresh_error: `${(e as Error).message} (${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC)`, refresh_tried: now });
  }
}

/* ---------- Instagram's API ---------- */

export class IgError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
  }
}

interface Budget {
  /** Calls left in this request (Cloudflare's free plan allows 50 per request). */
  calls: number;
}

async function graph<T>(method: 'GET' | 'POST', path: string, params: Record<string, string>, token: string, budget: Budget): Promise<T> {
  if (budget.calls-- <= 0) throw new IgError('Out of calls for now.', true);
  const url = new URL(apiFor(token) + path);
  const p = new URLSearchParams(params);
  if (method === 'GET') url.search = p.toString();
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, body: method === 'POST' ? p : undefined });
  } catch (e) {
    throw new IgError(`Couldn't reach Instagram: ${(e as Error).message}`, true);
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number; is_transient?: boolean; error_user_msg?: string } };
  if (!res.ok || body.error) {
    const e = body.error ?? {};
    // Rate limits, Instagram busy or a hiccup: try again later. Anything else (a bad photo, a bad token): it failed.
    const retry = res.status >= 500 || Boolean(e.is_transient) || [1, 2, 4, 17, 32, 613, 9007].includes(Number(e.code));
    throw new IgError(e.error_user_msg || e.message || `Instagram answered ${res.status}.`, retry);
  }
  return body;
}

/** How many posts the account has published through the API in the last 24 hours, and its limit (50 today). */
async function publishingLimit(userId: string, token: string, budget: Budget) {
  const r = await graph<{ data?: { quota_usage?: number; config?: { quota_total?: number } }[] }>('GET', `/${userId}/content_publishing_limit`, { fields: 'quota_usage,config' }, token, budget);
  const d = r.data?.[0];
  return { used: Number(d?.quota_usage ?? 0), total: Number(d?.config?.quota_total ?? 50) };
}

/* ---------- posting, a step at a time ---------- */

async function save(db: D1Database, id: string, fields: Partial<IgPostRow>) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  await db
    .prepare(`UPDATE ig_posts SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`)
    .bind(id, ...keys.map((k) => (fields as Record<string, unknown>)[k] ?? null))
    .run();
}

async function deleteMedia(db: D1Database, id: string) {
  await db.prepare('DELETE FROM ig_media WHERE post_id = ?1').bind(id).run();
}

/**
 * Moves one post along as far as it can go now: creates its containers,
 * checks Instagram has processed them, publishes. Safe to call again and
 * again (from the page every few seconds, from the cron every 5 minutes):
 * a lease stops two calls working on the same post at once.
 */
export async function advance(env: Env, id: string, origin: string, now: number, budget: Budget = { calls: 30 }): Promise<IgPostRow | null> {
  const db = env.DB;
  const got = await db
    .prepare("UPDATE ig_posts SET lease = ?2 WHERE id = ?1 AND status IN ('queued', 'working') AND (lease IS NULL OR lease < ?3)")
    .bind(id, now + 2 * MINUTE, now)
    .run();
  if (!got.meta.changes) return postById(db, id);
  try {
    await step(env, id, origin, now, budget);
  } catch (e) {
    const err = e as IgError;
    if (err.retry) await save(db, id, { note: err.message });
    else await save(db, id, { status: 'failed', error: err.message, ended: now, note: null });
  } finally {
    await save(db, id, { lease: null });
  }
  return postById(db, id);
}

async function step(env: Env, id: string, origin: string, now: number, budget: Budget) {
  const db = env.DB;
  const userId = env.IG_USER_ID!.trim();
  const token = await igToken(env, now);
  let p = (await postById(db, id))!;

  if (p.status === 'queued') {
    const limit = await publishingLimit(userId, token, budget);
    if (limit.used >= limit.total) {
      await save(db, id, { note: `Instagram's limit of ${limit.total} posts a day is used up. It goes out when there's room.` });
      return;
    }
    p = { ...p, status: 'working', started: now, public_until: now + DAY, children: '[]', container: null, note: null };
    await save(db, id, { status: 'working', started: now, public_until: now + DAY, children: '[]', container: null, note: null });
  }
  if (p.status !== 'working') return;
  if (now - (p.started ?? now) > 23 * 60 * MINUTE) throw new IgError('Instagram didn’t finish within a day. Click Retry.', false);

  if (!p.container) {
    const media = (await db.prepare('SELECT token, idx FROM ig_media WHERE post_id = ?1 ORDER BY idx').bind(id).all<{ token: string; idx: number }>()).results;
    if (media.length !== p.photos || !media.length) throw new IgError('Its photos are gone. Use Copy to Instagram on Facebook again.', false);
    const urlOf = (t: string) => `${origin}/ig/media/${t}.jpg`;
    if (media.length === 1) {
      const c = await graph<{ id: string }>('POST', `/${userId}/media`, { image_url: urlOf(media[0].token), caption: p.caption }, token, budget);
      p.container = c.id;
      await save(db, id, { container: c.id, checked: null });
    } else {
      const children = JSON.parse(p.children || '[]') as string[];
      for (let i = children.length; i < media.length; i++) {
        const c = await graph<{ id: string }>('POST', `/${userId}/media`, { image_url: urlOf(media[i].token), is_carousel_item: 'true' }, token, budget);
        children.push(c.id);
        await save(db, id, { children: JSON.stringify(children) });
      }
      const c = await graph<{ id: string }>('POST', `/${userId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption: p.caption }, token, budget);
      p.container = c.id;
      await save(db, id, { container: c.id, checked: null });
    }
  }

  // Instagram processes the container (usually seconds), then it can be published.
  const s = await graph<{ status_code?: string }>('GET', `/${p.container}`, { fields: 'status_code' }, token, budget);
  await save(db, id, { checked: now });
  if (s.status_code === 'IN_PROGRESS' || !s.status_code) {
    await save(db, id, { note: 'Instagram is processing the photos…' });
    return;
  }
  if (s.status_code === 'ERROR') throw new IgError('Instagram couldn’t process the photos.', false);
  if (s.status_code === 'EXPIRED') throw new IgError('Instagram’s upload expired (not published within a day). Click Retry.', false);
  let mediaId: string | null = null;
  if (s.status_code === 'FINISHED') {
    const limit = await publishingLimit(userId, token, budget);
    if (limit.used >= limit.total) {
      await save(db, id, { note: `Instagram's limit of ${limit.total} posts a day is used up. It goes out when there's room.` });
      return;
    }
    mediaId = (await graph<{ id: string }>('POST', `/${userId}/media_publish`, { creation_id: p.container }, token, budget)).id;
  }
  // PUBLISHED: it went out (an earlier call's answer was lost).
  let permalink: string | null = null;
  if (mediaId) permalink = (await graph<{ permalink?: string }>('GET', `/${mediaId}`, { fields: 'permalink' }, token, budget).catch(() => ({ permalink: undefined }))).permalink ?? null;
  await save(db, id, { status: 'published', media_id: mediaId, permalink, posted: now, ended: now, note: null, error: null });
  await deleteMedia(db, id);
}

/* ---------- the cron: every 5 minutes ---------- */

/** Torque's address, for the photo links Instagram downloads (the cron has no request to read it from). */
async function rememberOrigin(db: D1Database, origin: string) {
  const st = await getState(db);
  if (st.origin !== origin) await setState(db, { origin });
}

export async function igTick(env: Env, now = Date.now()): Promise<void> {
  if (!env.DB || !igConfigured(env)) return;
  await igInit(env.DB);
  await maybeRefresh(env, now);
  await cleanup(env.DB, now);
  const origin = (await getState(env.DB)).origin;
  if (!origin) return; // Torque hasn't been opened since this was set up.
  const db = env.DB;
  const budget: Budget = { calls: 40 };
  // Anything already on its way, and listings you just published on Facebook (if the page was closed).
  const live = (await db.prepare("SELECT id, source, status FROM ig_posts WHERE status IN ('working', 'queued') ORDER BY created").all<Pick<IgPostRow, 'id' | 'source' | 'status'>>()).results;
  for (const p of live.filter((x) => x.status === 'working' || x.source === 'publish').slice(0, 3)) await advance(env, p.id, origin, now, budget);
  // The next copied listing, when the spacing allows.
  const copying = live.some((x) => x.source === 'copy' && x.status === 'working');
  const next = live.find((x) => x.source === 'copy' && x.status === 'queued');
  if (next && !copying && (await copyAllowedAt(db, now)) <= now) await advance(env, next.id, origin, now, budget);
}

/** When the next copied listing may go (every Torque post counts: 20 minutes apart, 15 a day). */
async function copyAllowedAt(db: D1Database, now: number) {
  const starts = (await db.prepare("SELECT started FROM ig_posts WHERE started > ?1 AND status != 'failed'").bind(now - DAY).all<{ started: number }>()).results;
  return nextCopyAt(
    starts.map((r) => r.started),
    now,
  );
}

/** Photos are deleted once posted, a day after a post fails, and once their public day is over. */
export async function cleanup(db: D1Database, now: number) {
  await db.batch([
    db.prepare("UPDATE ig_posts SET status = 'failed', error = 'The photos didn’t finish uploading.', ended = ?1 WHERE status = 'uploading' AND created < ?2").bind(now, now - DAY),
    db.prepare(
      "DELETE FROM ig_media WHERE post_id IN (SELECT id FROM ig_posts WHERE status = 'published' OR (status = 'failed' AND ended < ?1) OR (public_until IS NOT NULL AND public_until < ?2))",
    ).bind(now - KEEP_FAILED, now),
    db.prepare('DELETE FROM ig_media WHERE post_id NOT IN (SELECT id FROM ig_posts)'),
  ]);
}

/* ---------- the public photo links ---------- */

/** GET /ig/media/<random>.jpg: only while its post is being sent to Instagram (24 hours at most). */
export async function igMedia(request: Request, env: Env, path: string): Promise<Response> {
  const m = /^\/ig\/media\/([a-f0-9]{48})\.jpg$/.exec(path);
  if (!m || (request.method !== 'GET' && request.method !== 'HEAD') || !env.DB) return new Response('Not found', { status: 404 });
  await igInit(env.DB);
  const row = await env.DB.prepare('SELECT m.data FROM ig_media m JOIN ig_posts p ON p.id = m.post_id WHERE m.token = ?1 AND p.public_until > ?2')
    .bind(m[1], Date.now())
    .first<{ data: string }>();
  if (!row) return new Response('Not found', { status: 404 });
  const bytes = fromBase64(row.data);
  return new Response(request.method === 'HEAD' ? null : bytes, {
    headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

/* ---------- /api/ig (logged in) ---------- */

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '') || null;

/**
 * Whether Instagram answers with this token: a good answer is kept for 10
 * minutes; after a failure (or with Check now) it's asked again straight away.
 */
async function whoAmI(env: Env, now: number, fresh = false): Promise<{ username: string | null; error: string | null }> {
  const st = await getState(env.DB);
  if (!fresh && !st.me_error && now - Number(st.me_checked || 0) < 10 * MINUTE) return { username: st.username || null, error: st.me_error || null };
  try {
    // The account itself (with a system user's token, /me would be the system user, not @ridewithbyron).
    const me = await graph<{ username?: string }>('GET', `/${env.IG_USER_ID!.trim()}`, { fields: 'username' }, await igToken(env, now), { calls: 1 });
    await setState(env.DB, { username: me.username ?? '', me_error: '', me_checked: now });
    return { username: me.username ?? null, error: null };
  } catch (e) {
    await setState(env.DB, { me_error: (e as Error).message, me_checked: now });
    return { username: st.username || null, error: (e as Error).message };
  }
}

async function status(env: Env, now: number, fresh = false): Promise<Response> {
  const missing = [!env.IG_USER_ID?.trim() && 'IG_USER_ID', !env.IG_ACCESS_TOKEN?.trim() && 'IG_ACCESS_TOKEN'].filter(Boolean);
  const posts = (await env.DB.prepare('SELECT * FROM ig_posts ORDER BY created DESC LIMIT 300').all<IgPostRow>()).results.map(view);
  if (missing.length) return json(200, { configured: false, missing, posts });
  await igToken(env, now);
  const me = await whoAmI(env, now, fresh);
  const st = await getState(env.DB);
  return json(200, {
    configured: true,
    missing,
    connected: !me.error,
    username: me.username,
    error: me.error,
    tokenExpires: isFacebookToken(st.token || '') ? null : Number(st.expires) || null,
    tokenRefreshed: Number(st.token_at) || null,
    refreshError: st.refresh_error || null,
    nextCopyAt: await copyAllowedAt(env.DB, now),
    posts,
  });
}

interface NewPost {
  source?: string;
  title?: string;
  description?: string;
  fbListingId?: string;
  unitId?: string;
  stock?: string;
  photos?: number;
}

async function create(request: Request, env: Env, now: number): Promise<Response> {
  if (!igConfigured(env)) return json(503, { error: 'Instagram isn’t set up yet. Add IG_USER_ID and IG_ACCESS_TOKEN in Cloudflare (see the README).' });
  const b = ((await request.json().catch(() => null)) ?? {}) as NewPost;
  const source: IgSource = b.source === 'copy' ? 'copy' : 'publish';
  const description = typeof b.description === 'string' ? b.description.slice(0, 9000) : '';
  const title = clean(b.title, 200);
  const photos = Math.floor(Number(b.photos));
  if (!(photos >= 1 && photos <= IG_MAX_PHOTOS)) return json(400, { error: `A post takes 1 to ${IG_MAX_PHOTOS} photos.` });
  const key = { fbListingId: clean(b.fbListingId, 40)?.replace(/\D/g, '') || null, unitId: clean(b.unitId, 80), stock: clean(b.stock, 40) };
  // Copies are skipped when the listing is already on Instagram (by Facebook listing, unit or stock number).
  if (source === 'copy') {
    const others = (await env.DB.prepare("SELECT * FROM ig_posts WHERE status != 'failed'").all<IgPostRow>()).results;
    const dup = findDuplicate(
      key,
      others.map((r) => ({ ...view(r), status: r.status })),
    );
    if (dup) return json(200, { duplicate: dup });
  }
  const id = `ig-${now.toString(36)}-${randomHex(4)}`;
  await env.DB.prepare('INSERT INTO ig_posts (id, created, source, status, title, caption, fb_listing_id, unit_id, stock, photos) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, now, source, 'uploading', title, buildCaption(description, title ?? ''), key.fbListingId, key.unitId, key.stock, photos)
    .run();
  return json(200, { post: view((await postById(env.DB, id))!) });
}

async function putPhoto(request: Request, env: Env, id: string, idx: number, now: number): Promise<Response> {
  const p = await postById(env.DB, id);
  if (!p) return json(404, { error: 'No such post.' });
  if (p.status !== 'uploading') return json(409, { error: 'This post’s photos are already in.' });
  if (!(idx >= 0 && idx < p.photos)) return json(400, { error: 'Bad photo number.' });
  const data = (await request.text()).trim();
  // A JPEG starts FF D8 FF ("/9j/" in base64).
  if (!data.startsWith('/9j/') || !/^[A-Za-z0-9+/]+=*$/.test(data)) return json(400, { error: 'Only JPEG photos (base64).' });
  if (data.length > MAX_PHOTO_B64) return json(413, { error: 'That photo is too big.' });
  await env.DB.prepare('INSERT INTO ig_media (token, post_id, idx, data, created) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(post_id, idx) DO UPDATE SET data = excluded.data')
    .bind(randomHex(24), id, idx, data, now)
    .run();
  return json(200, { ok: true });
}

export async function igApi(request: Request, env: Env, path: string, origin: string): Promise<Response> {
  if (!env.DB) return json(503, { error: 'No database yet.' });
  await igInit(env.DB);
  const now = Date.now();
  if (igConfigured(env)) await rememberOrigin(env.DB, origin);
  const method = request.method;
  if (path === '/api/ig' && method === 'GET') return status(env, now, new URL(request.url).searchParams.has('check'));
  if (path === '/api/ig/check' && method === 'POST') {
    const b = ((await request.json().catch(() => null)) ?? {}) as { fbListingIds?: unknown[] };
    const ids = (Array.isArray(b.fbListingIds) ? b.fbListingIds : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean).slice(0, 500);
    const rows = (await env.DB.prepare("SELECT fb_listing_id FROM ig_posts WHERE status != 'failed' AND fb_listing_id IS NOT NULL").all<{ fb_listing_id: string }>()).results;
    const have = new Set(rows.map((r) => r.fb_listing_id));
    return json(200, { posted: ids.filter((x) => have.has(x)) });
  }
  if (path === '/api/ig/posts' && method === 'POST') return create(request, env, now);
  const photo = /^\/api\/ig\/posts\/([\w-]+)\/photos\/(\d+)$/.exec(path);
  if (photo && method === 'PUT') return putPhoto(request, env, photo[1], Number(photo[2]), now);
  const m = /^\/api\/ig\/posts\/([\w-]+)(?:\/(ready|advance|retry))?$/.exec(path);
  if (!m) return json(404, { error: 'Not found.' });
  const [, id, action] = m;
  const p = await postById(env.DB, id);
  if (!p) return json(404, { error: 'No such post.' });
  if (!action && method === 'DELETE') {
    if (p.status === 'working') return json(409, { error: 'It’s being posted right now.' });
    await env.DB.batch([env.DB.prepare('DELETE FROM ig_media WHERE post_id = ?1').bind(id), env.DB.prepare('DELETE FROM ig_posts WHERE id = ?1').bind(id)]);
    return json(200, { ok: true });
  }
  if (method !== 'POST') return json(405, { error: 'POST only.' });
  if (action === 'ready') {
    if (p.status !== 'uploading') return json(200, { post: view(p) });
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM ig_media WHERE post_id = ?1').bind(id).first<{ n: number }>())?.n ?? 0;
    if (n !== p.photos) return json(400, { error: `${p.photos - n} photo(s) didn’t upload. Try again.` });
    await save(env.DB, id, { status: 'queued' });
    return json(200, { post: view((await postById(env.DB, id))!) });
  }
  if (action === 'advance') {
    if (!igConfigured(env)) return json(503, { error: 'Instagram isn’t set up yet.' });
    // Copied listings wait their turn (the cron); a listing you just published goes now.
    if (p.source === 'copy' && p.status === 'queued') return json(200, { post: view(p) });
    return json(200, { post: view((await advance(env, id, origin, now))!) });
  }
  if (action === 'retry') {
    if (p.status !== 'failed') return json(200, { post: view(p) });
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM ig_media WHERE post_id = ?1').bind(id).first<{ n: number }>())?.n ?? 0;
    if (n !== p.photos) return json(410, { error: 'Its photos have been deleted (kept a day after a failure). Use Copy to Instagram on Facebook to send it again.' });
    await save(env.DB, id, { status: 'queued', children: null, container: null, started: null, public_until: null, checked: null, error: null, note: null, ended: null });
    const fresh = (await postById(env.DB, id))!;
    return json(200, { post: view(fresh.source === 'publish' && igConfigured(env) ? ((await advance(env, id, origin, now)) ?? fresh) : fresh) });
  }
  return json(404, { error: 'Not found.' });
}
