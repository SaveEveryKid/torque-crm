import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The extension's plain scripts attach to `self.Byron`; load them the same way here.
const load = (...files: string[]) => {
  const self: Record<string, unknown> = {};
  for (const f of files) new Function('self', 'window', readFileSync(`extension/${f}`, 'utf8'))(self, self);
  return self.Byron as { constants: Record<string, any>; photo: { sizeFor: (w: number, h: number) => { width: number; height: number } } };
};

describe('Torque Marketplace Lister (extension)', () => {
  const B = load('lib/constants.js', 'lib/utils.js', 'lib/photo.js');
  const C = B.constants;

  it('puts nothing on the photos: no logo, badge or payment anywhere in the extension', () => {
    expect(existsSync('extension/watermarks')).toBe(false);
    for (const f of readdirSync('extension', { recursive: true }) as string[]) {
      expect(f).not.toMatch(/\.(png|jpe?g|webp)$/);
      if (/\.(js|json)$/.test(f)) expect(readFileSync(`extension/${f}`, 'utf8'), f).not.toMatch(/shoals outdoor|dx1app|stamp\(|paymentMark|globalAlpha/i);
    }
    // One picture is drawn per photo: the photo itself.
    expect(readFileSync('extension/lib/photo.js', 'utf8').match(/drawImage\(/g)).toHaveLength(1);
    expect(B.photo.sizeFor(4096, 3072)).toEqual({ width: 2048, height: 1536 });
    expect(B.photo.sizeFor(640, 480)).toEqual({ width: 640, height: 480 });
  });

  it('fills Car/Truck in Tuscumbia from what the website says, and guesses nothing', () => {
    expect([C.VEHICLE_TYPE, C.LOCATION, C.MAX_PHOTOS]).toEqual(['Car/Truck', 'Tuscumbia, Alabama', 20]);
    expect(C.fbColors('Snow White Pearl')[0]).toBe('White');
    expect(C.fuelTypes('Gasoline Fuel', '2022 Chevrolet Equinox')[0]).toBe('Gasoline');
    expect(C.fuelTypes('Gas/Electric Hybrid', '')).toEqual(['Hybrid']);
    expect(C.fuelTypes('', '2025 Toyota Camry Hybrid')).toEqual(['Hybrid']);
    expect(C.fuelTypes('', '2020 Honda Civic')).toEqual([]);
    expect([C.bodyStyles('SUVs'), C.bodyStyles('Crew Cab Pickup'), C.bodyStyles('Cars')]).toEqual([['SUV'], ['Truck'], []]);
    expect(C.transmissions('6-Speed Automatic')[0]).toBe('Automatic transmission');
    expect(C.transmissions('')).toEqual([]);
  });

  it("only takes the dealer's photos, only from Torque, and never publishes", () => {
    expect(C.PHOTO_HOST.test('vehicle-images.carscommerce.inc')).toBe(true);
    expect(C.PHOTO_HOST.test('carscommerce.inc.evil.com')).toBe(false);
    const bg = readFileSync('extension/background.js', 'utf8');
    expect(bg).toMatch(/CRM_ORIGINS\.indexOf\(origin\) === -1/);
    expect(bg).toMatch(/PHOTO_HOST\.test\(host\)/);
    expect(readFileSync('extension/content/facebook.js', 'utf8')).not.toMatch(/publish[^\n]*\.click\(/i);
  });
});

describe('what a listing says', async () => {
  const { DEFAULT_LISTING_TEXT, listingText, toListing, MIN_EXTENSION } = await import('../src/crm/lister');
  const { readUnit } = await import('../src/crm/inventory');
  it('is the short text, yours if you changed it', () => {
    expect(listingText(undefined)).toBe('Number one in customer service in my area.\nInbox me for details or a test drive!');
    expect(listingText('  Inbox me!  ')).toBe('Inbox me!');
    expect(load('lib/constants.js').constants.DESCRIPTION).toBe(DEFAULT_LISTING_TEXT);
    expect(load('lib/constants.js').constants.VERSION).toBe(MIN_EXTENSION);
  });
  it('never carries the miles or a payment', () => {
    const u = readUnit({ objectID: 'a', year: 2021, make: 'Kia', model: 'Sportage', type: 'Used', price: 13391, miles: 119095 } as never);
    const sent = JSON.stringify(toListing(u, ['https://vehicle-images.carscommerce.inc/a.webp'], DEFAULT_LISTING_TEXT));
    expect(sent).not.toMatch(/119,?095|miles|payment/);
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
  it('are sent with the listing, in your order, alongside dealer photos', () => {
    const u = { id: 'u1', title: '2026 Polaris Sportsman 450', year: '2026', make: 'Polaris', model: 'Sportsman 450', price: 5699, photos: [] } as never;
    const mine = 'data:image/jpeg;base64,AAAA';
    const l = toListing(u, [mine, 'https://cdpcdn.dx1app.com/a.jpg', 'data:image/jpeg;base64,BBBB'], 'x');
    expect(l.photos).toEqual(['upload:0', 'https://cdpcdn.dx1app.com/a.jpg', 'upload:1']);
    expect(l.uploads).toEqual([mine, 'data:image/jpeg;base64,BBBB']);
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
    expect(toListing(u, ['https://cdpcdn.dx1app.com/a.jpg'], 'x')).toMatchObject({ condition: 'New', stock: 'R1', photos: ['https://cdpcdn.dx1app.com/a.jpg'] });
  });
});

