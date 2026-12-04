import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The extension's plain scripts attach to `self.Byron`; load them the same way here.
const load = (...files: string[]) => {
  const self: Record<string, unknown> = {};
  for (const f of files) new Function('self', 'window', readFileSync(`extension/${f}`, 'utf8'))(self, self);
  return self.Byron as {
    constants: { DESCRIPTION: string; describe: (p: number | null) => string; VEHICLE_TYPE: string; INTERIOR_COLOR: string; fbColors: (c: string) => string[]; fuelTypes: (t: string) => string[]; LOCATION: string; MAX_PHOTOS: number; STORE_LOGO_CORNER: string; WATERMARKS: { file?: string; width: number; corner: string; opacity: number }[]; PAYMENT_MARK: { file?: string; width: number; corner: string; opacity: number } };
    watermark: {
      placement: (pw: number, ph: number, mw: number, mh: number, spec: object) => { x: number; y: number; w: number; h: number };
      isStoreFramed: (px: Uint8ClampedArray) => boolean;
      cornerSpec: (spec: object, corner: string) => object;
      arrange: (specs: object[], logo: string | null, usual: string) => { corner: string }[];
      logoCorner: (gray: Float32Array, w: number, h: number, t: { w: number; h: number; data: Float32Array }[]) => string | null;
    };
  };
};

describe('Torque Marketplace Lister (extension)', () => {
  const B = load('lib/constants.js', 'lib/utils.js', 'lib/watermark.js');

  it('lists as vehicle type Other, in Florence, with the exact description', () => {
    expect(B.constants.VEHICLE_TYPE).toBe('Powersport');
    expect(B.constants.INTERIOR_COLOR).toBe('Black');
    expect(B.constants.fbColors('Stealth Gray')[0]).toBe('Gray');
    expect(B.constants.fbColors('Sage Green')).toEqual(['Green']);
    expect(B.constants.fbColors('Havasu Red Pearl')[0]).toBe('Red');
    expect(B.constants.fbColors('Ghost White')[0]).toBe('White');
    expect(B.constants.fbColors('Desert Sand')[0]).toBe('Tan');
    expect(B.constants.fbColors('')).toEqual([]);
    expect(B.constants.fuelTypes('2027 Polaris Ranger 500')[0]).toBe('Gasoline');
    expect(B.constants.fuelTypes('2026 Polaris Ranger XP Kinetic Ultimate')).toEqual(['Electric']);
    expect(B.constants.LOCATION).toBe('Florence, Alabama');
    expect(B.constants.MAX_PHOTOS).toBe(20);
    // Less is more: the hook first (the payment you typed, exactly), details underneath.
    expect(B.constants.describe(100)).toBe(
      'NO DEALER FEES · Est. monthly payments of $100* · In stock in Florence\nMessage me for out-the-door price.\n\nByron Green · Shoals Outdoor Sports\n\n*With approved credit. Estimated payment; actual rate, term, down payment and payment depend on credit approval.',
    );
    expect(B.constants.describe(1234.5)).toContain('Est. monthly payments of $1,234.50*');
    expect(B.constants.describe(99.99)).toContain('Est. monthly payments of $99.99*');
    // No payment: none in the hook and no disclosure.
    expect(B.constants.describe(null)).toBe('NO DEALER FEES · In stock in Florence\nMessage me for out-the-door price.\n\nByron Green · Shoals Outdoor Sports');
    expect(B.constants.describe(0)).not.toContain('{payment}');
    expect(B.constants.DESCRIPTION).not.toContain('Proudly serving');
    // Facebook flags links as spam: the website is spelled out.
    expect(B.constants.DESCRIPTION).not.toMatch(/www\.|\.com|https?:/);
    expect(B.constants.DESCRIPTION).not.toContain('For Sale By Dealer');
  });

  it("just the payment and Byron's see-through badge (no Call Byron, no added store logo; the store's logo comes off)", () => {
    expect(B.constants.WATERMARKS.map((m) => [m.file, m.corner])).toEqual([['watermarks/byron-badge.png', 'bottom-right']]);
    expect((B.constants.WATERMARKS[0] as unknown as { replacesLogo: boolean }).replacesLogo).toBe(true);
    expect((B.constants as unknown as { ERASE_STORE_LOGO: boolean }).ERASE_STORE_LOGO).toBe(true);
    expect(B.constants.WATERMARKS[0].opacity).toBeLessThanOrEqual(0.65);
    expect(B.constants.PAYMENT_MARK.corner).toBe('top-left');
    expect((B.constants as unknown as { ADD_STORE_LOGO: boolean }).ADD_STORE_LOGO).toBe(false);
    expect(JSON.stringify(B.constants)).not.toMatch(/call-byron/i);
    // The placement math, with a top-left mark and a bottom-left one.
    const W = [{ width: 0.44, corner: 'top-left', opacity: 0.8 }, { width: 0.36, corner: 'bottom-left', opacity: 0.85 }];
    expect(JSON.stringify(B.constants)).not.toMatch(/no-dealer-fees|easy-buying/i);
    expect(B.constants.STORE_LOGO_CORNER).toBe('bottom-right');
    for (const m of W) expect(m.opacity).toBeGreaterThan(0.7), expect(m.opacity).toBeLessThan(1);
    const call = B.watermark.cornerSpec(W[0], 'top-left');
    const p = B.watermark.placement(1920, 1440, 2031, 884, call);
    expect([p.x, p.y]).toEqual([48, 43]);
    expect(p.w).toBeGreaterThan(700);
    const bl = B.watermark.placement(1920, 1440, 1400, 434, B.watermark.cornerSpec(W[1], 'bottom-left'));
    expect([bl.x, bl.y + bl.h]).toEqual([48, 1397]);
    // A wide, short photo: kept under a third of the height.
    expect(B.watermark.placement(3000, 600, 2031, 884, call).h).toBeLessThanOrEqual(200);
  });

  it('a photo without the store logo gets it bottom-right (same size as on your own photos)', () => {
    const L = (B.constants as unknown as { STORE_LOGO: { file: string; width: number; portraitWidth: number; margin: number } }).STORE_LOGO;
    expect(L.file).toBe('watermarks/store-logo.png');
    const place = (B.watermark as unknown as { logoPlacement: (W: number, H: number, w: number, h: number, s: typeof L, c: string) => { x: number; y: number; w: number; h: number } }).logoPlacement;
    expect(place(1920, 1440, 600, 300, L, 'bottom-right')).toEqual({ x: 1920 - 403 - 43, y: 1440 - 202 - 43, w: 403, h: 202 });
    expect(place(1440, 1920, 600, 300, L, 'bottom-right').w).toBe(432);
  });

  it('when the store logo is in another corner, that watermark moves to the free one', () => {
    // Taking the store logo off: the badge goes where the logo was (bottom-right when there was none);
    // the payment keeps top-left unless the logo was there, then it takes top-right.
    const replace = (B.watermark as unknown as { replaceArrange: (s: unknown[], l: string | null, u: string) => { corner: string }[] }).replaceArrange;
    const both = (logo: string | null) => replace([...B.constants.WATERMARKS, B.constants.PAYMENT_MARK], logo, 'bottom-right').map((s) => s.corner);
    expect(both(null)).toEqual(['bottom-right', 'top-left']);
    expect(both('bottom-right')).toEqual(['bottom-right', 'top-left']);
    expect(both('bottom-left')).toEqual(['bottom-left', 'top-left']);
    expect(both('top-left')).toEqual(['top-left', 'top-right']);
    const W = [{ width: 0.44, corner: 'top-left', opacity: 0.8 }, { width: 0.36, corner: 'bottom-left', opacity: 0.85 }];
    const corners = (logo: string | null) => B.watermark.arrange(W, logo, 'bottom-right').map((s) => s.corner);
    expect(corners(null)).toEqual(['top-left', 'bottom-left']);
    expect(corners('bottom-right')).toEqual(['top-left', 'bottom-left']);
    expect(corners('top-left')).toEqual(['bottom-right', 'bottom-left']);
    expect(corners('top-right')).toEqual(['top-left', 'bottom-left']);
    expect(corners('bottom-left')).toEqual(['top-left', 'bottom-right']);
  });

  it('finds the store logo in whichever corner it is (and nowhere when there is none)', () => {
    // A stand-in "logo" pattern, and a noisy photo it's pasted into.
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 255;
    const logo = { w: 30, h: 22, data: Float32Array.from({ length: 30 * 22 }, (_, i) => ((i % 30) * 7 + Math.floor(i / 30) * 13) % 255) };
    const photo = (corner: string | null) => {
      const Wd = 240, Hd = 180, g = Float32Array.from({ length: Wd * Hd }, rnd);
      if (corner) {
        const x0 = /right/.test(corner) ? Wd - 40 : 8, y0 = /^bottom/.test(corner) ? Hd - 30 : 6;
        for (let y = 0; y < logo.h; y++) for (let x = 0; x < logo.w; x++) g[(y0 + y) * Wd + x0 + x] = logo.data[y * logo.w + x];
      }
      return B.watermark.logoCorner(g, Wd, Hd, [logo]);
    };
    for (const c of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) expect(photo(c)).toBe(c);
    expect(photo(null)).toBeNull();
  });

  it("finds exactly where the store logo is, so it can be taken off", () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 255;
    const logo = { w: 30, h: 22, data: Float32Array.from({ length: 30 * 22 }, (_, i) => ((i % 30) * 7 + Math.floor(i / 30) * 13) % 255) };
    const Wd = 240, Hd = 180, g = Float32Array.from({ length: Wd * Hd }, rnd);
    const x0 = Wd - 40, y0 = Hd - 30;
    for (let y = 0; y < logo.h; y++) for (let x = 0; x < logo.w; x++) g[(y0 + y) * Wd + x0 + x] = logo.data[y * logo.w + x];
    const box = (B.watermark as unknown as { logoBox: (g: Float32Array, W: number, H: number, t: unknown[]) => unknown }).logoBox(g, Wd, Hd, [logo]);
    expect(box).toEqual({ corner: 'bottom-right', x: x0, y: y0, w: 30, h: 22 });
  });

  it("photos with the store's branded frame are recognised (and left out), plain photos are not", () => {
    const fill = (f: (i: number) => [number, number, number]) => {
      const a = new Uint8ClampedArray(4 * 5000);
      for (let i = 0; i < 5000; i++) a.set([...f(i), 255], i * 4);
      return a;
    };
    expect(B.watermark.isStoreFramed(fill(() => [207, 216, 223]))).toBe(true);
    expect(B.watermark.isStoreFramed(fill((i) => [205 + (i % 3), 216, 224]))).toBe(true);
    // Gravel, grass, sky: not a frame.
    expect(B.watermark.isStoreFramed(fill((i) => [(i * 37) % 255, (i * 91) % 255, (i * 13) % 255]))).toBe(false);
    expect(B.watermark.isStoreFramed(fill(() => [120, 170, 230]))).toBe(false);
  });

  it('only Torque CRM can start a listing, and only with the dealer’s photos', () => {
    const bg = readFileSync('extension/background.js', 'utf8');
    expect(bg).toMatch(/CRM_ORIGINS\.indexOf\(origin\) === -1/);
    expect(bg).toMatch(/PHOTO_HOST\.test\(host\)/);
    // It never clicks Publish.
    expect(readFileSync('extension/content/facebook.js', 'utf8')).not.toMatch(/publish[^\n]*\.click\(/i);
  });
});

describe('Listed on Marketplace (CRM side)', async () => {
  const { mergeListed } = await import('../src/crm/lister');
  it("adds what the extension sent to Facebook, but keeps a newer 'not listed' you set", () => {
    const ours = { a: { at: '2026-11-02T10:00:00Z', title: 'A' }, b: { at: '2026-11-03T12:00:00Z', title: 'B', off: true } };
    const theirs = { a: { at: '2026-11-02T10:00:00Z', title: 'A' }, b: { at: '2026-11-03T09:00:00Z', title: 'B' }, c: { at: '2026-11-03T11:00:00Z', title: 'C' } };
    expect(mergeListed(ours, theirs)).toEqual({ ...ours, c: { at: '2026-11-03T11:00:00Z', title: 'C' } });
    // Listed again after being unmarked: back on.
    expect(mergeListed(ours, { b: { at: '2026-11-03T13:00:00Z', title: 'B' } })!.b).toEqual({ at: '2026-11-03T13:00:00Z', title: 'B' });
    // Nothing new: no save.
    expect(mergeListed(ours, { a: ours.a })).toBeNull();
  });
});

describe('Your own photos (CRM side)', async () => {
  const { toListing } = await import('../src/crm/lister');
  const { logoPlacement } = await import('../src/crm/ownPhotos');
  it('are sent with the listing, in your order, alongside dealer photos', () => {
    const u = { id: 'u1', title: '2026 Polaris Sportsman 450', year: '2026', make: 'Polaris', model: 'Sportsman 450', price: 5699, photos: [] } as never;
    const mine = 'data:image/jpeg;base64,AAAA';
    const l = toListing(u, [mine, 'https://cdpcdn.dx1app.com/a.jpg', 'data:image/jpeg;base64,BBBB'], 100, null);
    expect(l.photos).toEqual(['upload:0', 'https://cdpcdn.dx1app.com/a.jpg', 'upload:1']);
    expect(l.uploads).toEqual([mine, 'data:image/jpeg;base64,BBBB']);
  });
  it('get the store logo bottom-right, about a fifth of the width', () => {
    const p = logoPlacement(2048, 1536, 416, 297);
    expect(p.w).toBe(430);
    expect(p.x + p.w).toBe(2048 - 46);
    expect(p.y + p.h).toBe(1536 - 46);
    // A tall phone photo: a bit bigger so it reads the same.
    expect(logoPlacement(1536, 2048, 416, 297).w).toBe(461);
  });
});

describe('OfferUp is remembered separately from Facebook', () => {
  it('a unit sent to OfferUp is not marked as on Marketplace, and the other way round', async () => {
    const { kv } = await import('../src/core/storage/kv');
    const { markListed } = await import('../src/crm/lister');
    await kv.remove(['marketplace', 'offerup']);
    await markListed('u1', '2026 Ranger', false, 'offerup');
    await markListed('u2', '2026 RZR');
    const got = await kv.get(['marketplace', 'offerup']);
    expect(Object.keys(got.offerup as object)).toEqual(['u1']);
    expect(Object.keys(got.marketplace as object)).toEqual(['u2']);
    await markListed('u1', '2026 Ranger', true, 'offerup');
    expect(((await kv.get('offerup')).offerup as Record<string, { off?: boolean }>).u1.off).toBe(true);
  });

  it('a listing carries the condition and stock number OfferUp asks for', async () => {
    const { toListing } = await import('../src/crm/lister');
    const u = { id: 'u1', title: '2026 Polaris Ranger', year: '2026', make: 'Polaris', model: 'Ranger', price: 21999, condition: 'New', stock: 'R1' } as never;
    expect(toListing(u, ['https://cdpcdn.dx1app.com/a.jpg'], 299, null)).toMatchObject({ condition: 'New', stock: 'R1', photos: ['https://cdpcdn.dx1app.com/a.jpg'] });
  });
});

describe('the payment watermark wording', async () => {
  const { paymentLines } = await import('../src/crm/paymentMark');
  it('says est. monthly payments with the WAC disclosure', () => {
    expect(paymentLines(520)).toEqual(['EST. MONTHLY PAYMENTS OF', '$520*', '*WITH APPROVED CREDIT']);
    expect(paymentLines(99.5)[1]).toBe('$99.50*');
  });
});
