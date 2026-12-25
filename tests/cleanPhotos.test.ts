import { describe, expect, it } from 'vitest';
import { hasLogo, isAdCard, LOGO_CUT, type Pixels } from '../src/crm/cleanPhotos';

const photo = (w: number, h: number, back: number, ...boxes: [number, number, number, number, number][]): Pixels => {
  const d = new Uint8ClampedArray(w * h * 4).fill(255);
  const paint = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) d.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3);
  };
  paint(0, 0, 1, 1, back);
  for (const b of boxes) paint(...b);
  return { w, h, d };
};
const car: [number, number, number, number, number] = [0.15, 0.27, 0.85, 0.85, 40];

describe('the store logo on listing photos', () => {
  it('finds it on the studio photos, ribbon or not', () => {
    expect(hasLogo(photo(640, 480, 224, [0.35, 0.04, 0.63, 0.2, 20], car))).toBe(true);
    expect(hasLogo(photo(640, 480, 224, [0, 0, 0.2, 0.3, 90], [0.35, 0.04, 0.63, 0.2, 20], car))).toBe(true);
  });
  it('and on open-trunk shots, where it shows through the hatch', () => {
    expect(hasLogo(photo(640, 480, 224, [0.25, 0, 0.75, 0.25, 30], [0.3, 0.02, 0.7, 0.18, 224], [0.35, 0.04, 0.63, 0.14, 20], [0.2, 0.3, 0.8, 0.9, 40]))).toBe(true);
  });
  it('leaves everything else alone: plain backdrops, lot and wide photos', () => {
    expect(hasLogo(photo(640, 480, 224, car))).toBe(false);
    expect(hasLogo(photo(640, 480, 120, [0.35, 0.04, 0.63, 0.2, 20], car))).toBe(false);
    expect(hasLogo(photo(640, 360, 224, [0.35, 0.04, 0.63, 0.2, 20]))).toBe(false);
  });
  it('the crop goes below the lowest logo measured (20.6%)', () => {
    expect(LOGO_CUT).toBeGreaterThan(0.21);
    expect(LOGO_CUT).toBeLessThan(0.23);
  });
  it('"New Arrival" cards and store ads are left out, a single real photo is not', () => {
    expect(isAdCard(0, 1, 640, 427, false)).toBe(true);
    expect(isAdCard(0, 27, 640, 427, false)).toBe(true);
    expect(isAdCard(0, 1, 640, 480, true)).toBe(false);
    expect(isAdCard(8, 27, 640, 427, false)).toBe(false);
  });
});
