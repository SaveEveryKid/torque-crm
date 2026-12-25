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
    expect([C.bodyStyles('SUV'), C.bodyStyles('Truck'), C.bodyStyles('Car')]).toEqual([['SUV'], ['Truck'], []]);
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
  const { closingText, listingDescription, plainEngine, plainDrive, plainTransmission } = await import('../src/crm/listingText');
  const { toListing, MIN_EXTENSION, olderThan } = await import('../src/crm/lister');
  const { readUnit } = await import('../src/crm/inventory');
  const jeep = {
    vin: 'a', year: 2026, make: 'Jeep', model: 'Cherokee', trim: 'Laredo', type: 'Used', mileage: 12345, pricing: { our_price: 31300 },
    mechanical: { engine: '1.6L I4', transmission: 'CVT', drivetrain: '4WD', city_mpg: 39, highway_mpg: 35, fuel_type: 'Gas/Electric Hybrid' },
    styles: { exterior_color: 'Sting-Gray Clearcoat', exterior_color_generic: 'Gray', interior_color: 'Global Black', interior_color_generic: null },
  };
  const closing = closingText(undefined, 'Byron Green');
  it('the vehicle, a short list with the miles first, then the closing', () => {
    expect(listingDescription(readUnit(jeep), closing)).toBe(
      '2026 Jeep Cherokee Laredo\n\n• 12,345 miles\n• 1.6L 4-cyl hybrid engine, automatic\n• 4WD\n• 39 city / 35 hwy MPG\n• Gray exterior, black interior\n\nTrade-ins welcome. Message me for details or to set up a test drive!\n\n– Byron',
    );
    expect(closingText('  Text me. ', 'Byron')).toBe('Text me.');
  });
  it('leaves out what the website does not say; a new one says so instead of miles', () => {
    expect(listingDescription(readUnit({ vin: 'b', year: 2020, make: 'Honda', model: 'Civic', type: 'Used' }), 'X')).toBe('2020 Honda Civic\n\nX');
    expect(listingDescription(readUnit({ ...jeep, type: 'New', mileage: 3 }), 'X')).toContain('• Brand new\n');
    const ev = listingDescription(readUnit({ ...jeep, mechanical: { engine: 'Electric Motor', fuel_type: 'Electric Fuel System', city_mpg: 127, highway_mpg: 107 } }), 'X');
    expect(ev).toContain('• All-electric');
    expect(ev).not.toMatch(/MPG/);
  });
  it('engines, drive and transmissions in plain words', () => {
    const engines = ['i-FORCE MAX 2.4L 4-Cyl. Turbo Hybrid Powertrain', '3.6L V6 24V VVT', '2.3L EcoBoost I-4', '1.5T I4 DOHC 16V Turbocharged VTEC', 'HEMI 5.7L V8 Multi Displacement VVT', 'Duramax 6.6L V8 Turbodiesel', 'Cummins 6.7L I6 Turbodiesel', '2.5-Liter 4-Cyl', 'i-FORCE V6 Engine', '1.5L DOHC', ''];
    expect(engines.map((e) => plainEngine(e))).toEqual(['2.4L 4-cyl turbo hybrid', '3.6L V6', '2.3L 4-cyl turbo', '1.5L 4-cyl turbo', '5.7L V8', '6.6L V8 turbo diesel', '6.7L inline-6 turbo diesel', '2.5L 4-cyl', 'V6', '1.5L', '']);
    expect(plainEngine('3.6L V6', 'Gasoline/Mild Electric Hybrid')).toBe('3.6L V6');
    expect(['Part-time 4-Wheel Drive', 'All-Wheel Drive', 'Front-Wheel Drive Plus', 'RWD', ''].map(plainDrive)).toEqual(['4WD', 'AWD', 'Front-wheel drive', 'Rear-wheel drive', '']);
    expect(['10-Speed Automatic', 'eCVT', '6-Speed Manual', '8 Speed Dual Clutch', '8-Speed'].map(plainTransmission)).toEqual(['automatic', 'automatic', 'manual', 'automatic', '']);
  });
  it('the miles also go to the mileage box; nothing about a payment', () => {
    const l = toListing(readUnit(jeep), ['https://vehicle-images.carscommerce.inc/a.webp'], 'x');
    expect(l.miles).toBe(12345);
    expect(JSON.stringify(l)).not.toMatch(/payment/);
    expect(olderThan(load('lib/constants.js').constants.VERSION, MIN_EXTENSION)).toBe(false);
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

