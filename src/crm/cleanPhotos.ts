/**
 * NO STORE LOGO ON LISTING PHOTOS. The Singing River stores' studio photos
 * all have the store's logo on the backdrop, in the same place: the top fifth
 * (measured on 1,770 of them on 12/25/26: it never goes below 20.6% of the
 * height). Those are cropped just under it. On open-trunk shots the logo shows
 * through the raised hatch's glass, so any photo against that backdrop with
 * something in the logo's place is cropped too: a few interiors lose a bit of
 * headliner, which beats leaving a logo on. Everything else is left as it is.
 *
 * A vehicle waiting on pictures has one "New Arrival" card, which is all logo:
 * that one is left out (click it to use it anyway).
 */
export interface Pixels {
  w: number;
  h: number;
  /** RGBA. */
  d: Uint8ClampedArray;
}

/** How much comes off the top of a photo with the logo. */
export const LOGO_CUT = 0.215;

/** Could this photo have a store's logo on it (the studio backdrop, with something where the logo goes)? */
export function hasLogo({ w, h, d }: Pixels): boolean {
  if (Math.abs(w / h - 4 / 3) > 0.03) return false;
  // Light-grey backdrop in either top corner (a ribbon, a hatch or a door can cover one).
  const backdrop = (x0: number, x1: number) => {
    let n = 0;
    let sum = 0;
    let sq = 0;
    let tint = 0;
    for (let y = Math.floor(0.02 * h); y < 0.12 * h; y++)
      for (let x = Math.floor(x0 * w); x < x1 * w; x++) {
        const o = (y * w + x) * 4;
        const v = (d[o] + d[o + 1] + d[o + 2]) / 3;
        n++;
        sum += v;
        sq += v * v;
        tint += Math.max(d[o], d[o + 1], d[o + 2]) - Math.min(d[o], d[o + 1], d[o + 2]);
      }
    const mean = sum / n;
    const spread = Math.sqrt(Math.max(0, sq / n - mean * mean));
    return (mean >= 165 && spread <= 22 && tint / n <= 18) || (mean >= 200 && spread <= 45 && tint / n <= 8);
  };
  if (!backdrop(0.02, 0.14) && !backdrop(0.86, 0.98)) return false;
  let ink = 0;
  for (let y = 0; y < 0.2 * h; y++)
    for (let x = Math.floor(0.28 * w); x < 0.72 * w; x++) {
      const o = (y * w + x) * 4;
      if (Math.min(d[o], d[o + 1], d[o + 2]) < 165 && ++ink > 40) return true;
    }
  return false;
}

/** The first picture is a "New Arrival" card or a store ad (3:2, where the studio photos are 4:3). */
export const isAdCard = (index: number, count: number, w: number, h: number, logo: boolean): boolean => index === 0 && !logo && (count === 1 || Math.abs(w / h - 1.5) < 0.05);

export interface ReadyPhoto {
  /** What gets listed: a JPEG with the logo cropped off, or the website's own address when there's nothing to take off. */
  src: string;
  cropped: boolean;
  /** Left out unless you click it. */
  skip: boolean;
}

const canvasOf = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: w, height: h });
/** The used-car photos are the ones the stores put logos on; new Toyotas come with Toyota's own pictures. */
const fromStore = (url: string) => /\/\/vehicle-images\.carscommerce\.inc\//.test(url);

async function readyPhoto(url: string, index: number, count: number): Promise<ReadyPhoto> {
  if (!fromStore(url)) return { src: url, cropped: false, skip: false };
  const res = await fetch(`/dealer/photo?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(`Photo ${index + 1} didn't load.`);
  const photo = await createImageBitmap(await res.blob());
  try {
    const { width: W, height: H } = photo;
    const w = 640;
    const h = Math.round((w * H) / W);
    const look = canvasOf(w, h).getContext('2d', { willReadFrequently: true })!;
    look.drawImage(photo, 0, 0, w, h);
    const logo = hasLogo({ w, h, d: look.getImageData(0, 0, w, h).data });
    if (!logo) return { src: url, cropped: false, skip: isAdCard(index, count, W, H, logo) };
    const cut = Math.ceil(LOGO_CUT * H);
    const out = canvasOf(W, H - cut);
    out.getContext('2d')!.drawImage(photo, 0, -cut);
    return { src: out.toDataURL('image/jpeg', 0.93), cropped: true, skip: false };
  } finally {
    photo.close();
  }
}

/** A vehicle's photos, ready to list. One that can't be checked is dropped, never listed with a logo it might have. */
export async function readyPhotos(urls: string[]): Promise<{ photos: ReadyPhoto[]; failed: number }> {
  const out: (ReadyPhoto | null)[] = urls.map(() => null);
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < urls.length) {
        const i = next++;
        out[i] = await readyPhoto(urls[i], i, urls.length)
          .catch(() => readyPhoto(urls[i], i, urls.length))
          .catch(() => null);
      }
    }),
  );
  const photos = out.filter((p): p is ReadyPhoto => !!p);
  return { photos, failed: urls.length - photos.length };
}
