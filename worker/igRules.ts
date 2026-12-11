/**
 * INSTAGRAM RULES (pure, no Cloudflare or browser code): the caption, the
 * duplicate check, the copy queue's spacing and the photo shape. Used by the
 * Worker (worker/instagram.ts) and the Torque page (src/crm/instagram.ts).
 */

/* ---------- caption ---------- */

/** Instagram's caption limit (characters). */
export const CAPTION_MAX = 2200;

/** The model tag, from the listing title (first match wins). */
export const MODEL_TAGS: [RegExp, string][] = [
  [/\brzr\b/i, '#polarisrzr'],
  [/\branger\b/i, '#polarisranger'],
  [/\bgeneral\b/i, '#polarisgeneral'],
  [/\bsportsman\b/i, '#polarissportsman'],
];
/** When no model matches. As asked: #polaris (so the caption then has #polaris twice). */
export const NO_MODEL_TAG = '#polaris';

/** The 5 hashtags for a listing: #polaris, the model, #sxs #florenceal #theshoals. */
export function hashtagsFor(title: string, description = ''): string[] {
  const find = (text: string) => MODEL_TAGS.find(([re]) => re.test(text))?.[1];
  const model = find(title) ?? (title.trim() ? undefined : find(description)) ?? NO_MODEL_TAG;
  return ['#polaris', model, '#sxs', '#florenceal', '#theshoals'];
}

/** A hashtag as Instagram sees one: # then letters/numbers with at least one letter (#2026 isn't one). */
const HASHTAG = /(^|[^\p{L}\p{N}_&#])#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+/gu;
/** "Stock #R1234": a stock number, not a tag. Kept, without the # (which would make it a hashtag). */
const STOCK_NO = /\b(stock|stk|unit|item)(\s*)#(?=[\p{L}\p{N}])/giu;

/**
 * The description with its own hashtags taken out (Instagram gets exactly
 * our 5). Nothing else changes: a line that was only hashtags goes, and a
 * line that had one loses the gap it leaves.
 */
export function stripHashtags(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').replace(STOCK_NO, '$1$2').split('\n')) {
    HASHTAG.lastIndex = 0;
    if (!HASHTAG.test(line)) {
      out.push(line);
      continue;
    }
    const cleaned = line.replace(HASHTAG, '$1').replace(/[ \t]{2,}/g, ' ').trimEnd();
    if (cleaned.trim()) out.push(cleaned);
  }
  return out.join('\n').trim();
}

/**
 * The Instagram caption: the Marketplace description exactly as posted (its
 * own hashtags taken out), a blank line, then exactly 5 hashtags. Never a
 * link or a price that isn't already in the description.
 */
export function buildCaption(description: string, title: string): string {
  const tags = hashtagsFor(title, description).join(' ');
  let body = stripHashtags(description);
  const room = CAPTION_MAX - tags.length - 2;
  if (body.length > room) body = `${body.slice(0, room - 1).trimEnd()}…`;
  return body ? `${body}\n\n${tags}` : tags;
}

/** How many hashtags a caption has (for tests and checks). */
export const countHashtags = (caption: string) => [...caption.matchAll(HASHTAG)].length;

/* ---------- duplicates ---------- */

export interface ListingKey {
  fbListingId?: string | null;
  unitId?: string | null;
  stock?: string | null;
}

const normStock = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const norm = (s: string | null | undefined) => String(s ?? '').trim();

/** Same listing: the same Facebook listing ID, unit or stock number. */
export function sameListing(a: ListingKey, b: ListingKey): boolean {
  if (norm(a.fbListingId) && norm(a.fbListingId) === norm(b.fbListingId)) return true;
  if (norm(a.unitId) && norm(a.unitId) === norm(b.unitId)) return true;
  if (normStock(a.stock) && normStock(a.stock) === normStock(b.stock)) return true;
  return false;
}

/** The post this listing already has on Instagram (posted, queued or on its way), or null. Failed posts don't count. */
export function findDuplicate<T extends ListingKey & { status: string }>(key: ListingKey, posts: T[]): T | null {
  return posts.find((p) => p.status !== 'failed' && sameListing(key, p)) ?? null;
}

/* ---------- the copy queue's spacing ---------- */

export const MINUTE = 60_000;
export const DAY = 86_400_000;
/** Copied listings: at least 20 minutes apart… */
export const COPY_GAP = 20 * MINUTE;
/** …and no more than 15 in any 24 hours. */
export const COPY_DAY_MAX = 15;

/**
 * The earliest time the next copied listing may start posting, given when
 * each Torque Instagram post started (all of them count, copied or not).
 */
export function nextCopyAt(starts: number[], now: number): number {
  const recent = starts.filter((t) => t > now - DAY).sort((a, b) => a - b);
  let at = now;
  if (recent.length) at = Math.max(at, recent[recent.length - 1] + COPY_GAP);
  if (recent.length >= COPY_DAY_MAX) at = Math.max(at, recent[recent.length - COPY_DAY_MAX] + DAY);
  return at;
}

/* ---------- photo shape ---------- */

/** Instagram feed photos: 4:5 (tall) to 1.91:1 (wide), 320–1440 pixels wide, JPEG, up to 10 in a post here. */
export const IG_MIN_RATIO = 4 / 5;
export const IG_MAX_RATIO = 1.91;
export const IG_MAX_WIDTH = 1440;
export const IG_MIN_WIDTH = 320;
export const IG_MAX_PHOTOS = 10;

/** The size every photo in a post is padded to: the first photo's shape, kept inside Instagram's limits. */
export function igFrame(width: number, height: number): { width: number; height: number } {
  const ratio = Math.min(IG_MAX_RATIO, Math.max(IG_MIN_RATIO, width / height));
  const w = Math.round(Math.min(IG_MAX_WIDTH, Math.max(IG_MIN_WIDTH, width)));
  return { width: w, height: Math.round(w / ratio) };
}

/** Where a photo goes inside the frame: as big as fits, centred, never cropped (the rest is padding). */
export function fitInside(width: number, height: number, frameW: number, frameH: number) {
  const s = Math.min(frameW / width, frameH / height);
  const w = Math.min(frameW, Math.round(width * s));
  const h = Math.min(frameH, Math.round(height * s));
  return { x: Math.floor((frameW - w) / 2), y: Math.floor((frameH - h) / 2), width: w, height: h };
}
