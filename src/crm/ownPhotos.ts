/**
 * YOUR OWN PHOTOS for a Marketplace listing: turned upright and saved at
 * Facebook's size (2048 px on the long side). Nothing else about the photo
 * changes, and nothing is ever drawn on it.
 */
const MAX_SIDE = 2048;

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
