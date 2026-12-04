/**
 * YOUR OWN PHOTOS for a Marketplace listing: turned upright and saved at
 * Facebook's size (2048 px on the long side). Nothing else about the photo
 * changes. The extension then adds your badge, the same as on every other
 * photo. (logoPlacement is kept for reference; the store logo is no longer
 * stamped on, since the badge carries it.)
 */
const MAX_SIDE = 2048;
/** Where the logo goes: bottom-right, about a fifth of the photo's width (a bit more on tall photos), like the website's. */
export function logoPlacement(W: number, H: number, logoW: number, logoH: number) {
  const w = Math.round(W * (W >= H ? 0.21 : 0.3));
  const h = Math.round((w * logoH) / logoW);
  const margin = Math.round(Math.min(W, H) * 0.03);
  return { x: W - w - margin, y: H - h - margin, w, h };
}

/** One of your photos, ready to list: upright and Facebook-sized. A JPEG data URL. */
export async function prepareOwnPhoto(file: Blob): Promise<string> {
  // Phones save some photos sideways with a "turn me" note: honour it.
  const photo = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error("That file isn't a photo Chrome can open (JPEG, PNG or WebP).");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(photo.width, photo.height));
  const W = Math.round(photo.width * scale);
  const H = Math.round(photo.height * scale);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d')!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(photo, 0, 0, W, H);
  photo.close();
  return c.toDataURL('image/jpeg', 0.9);
}
