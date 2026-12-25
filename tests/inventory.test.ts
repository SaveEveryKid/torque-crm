import { describe, expect, it } from 'vitest';
import { bodyOf, findUnits, isMine, readUnit, usefulFacets } from '../src/crm/inventory';

const VIN = '3GNAXHEV0NS171390';
const equinox = {
  vin: VIN, stock: 'NS171390', type: 'Used', year: 2022, make: 'Chevrolet', model: 'Equinox', trim: ' LS', mileage: 95897, status: 'publish', date_in_stock: '2026-11-16T00:00:00.000Z',
  vdp_url: 'https://www.singingrivertoyota.com/inventory/x/', body_details: { type: 'SUVs' }, styles: { exterior_color: 'Silver Ice Metallic', interior_color: 'Medium Ash Gray' },
  mechanical: { fuel_type: 'Gasoline Fuel', transmission: '6-Speed Automatic', drivetrain: 'FWD' }, pricing: { our_price: 14391, price: 14391, msrp: 15261 },
  dealer: { location: 'Singing River Toyota' }, media: { images: ['https://vehicle-images.carscommerce.inc/a/1.webp', 'https://vehicle-images.carscommerce.inc/a/2.webp', 'https://vehicle-images.carscommerce.inc/a/1.webp'] },
};

describe('a Singing River Toyota vehicle', () => {
  it('reads the vehicle, with the advertised price and retail next to it', () => {
    expect(readUnit(equinox)).toMatchObject({ id: VIN, title: '2022 Chevrolet Equinox LS', year: '2022', model: 'Equinox LS', condition: 'Used', type: 'SUV', price: 14391, msrp: 15261, stock: 'NS171390', usage: '95,897 mi', color: 'Silver Ice Metallic', pending: false });
    expect(readUnit(equinox).photos).toHaveLength(2);
  });
  it('no price on the site: call for price, never retail; missing parts are fine', () => {
    expect(readUnit({ ...equinox, pricing: { our_price: 0, price: 0, msrp: 15261 } })).toMatchObject({ price: null, msrp: null });
    expect(readUnit({ vin: 'x' })).toMatchObject({ title: 'Vehicle', photos: [], image: null, price: null });
    expect(readUnit({ ...equinox, status: 'pend-sale' }).pending).toBe(true);
  });
  it('a new car with no location is at this store', () => {
    expect(readUnit({ ...equinox, type: 'New', dealer: { location: null } }).location).toBe('Singing River Toyota');
  });
  it('Steve Rayman vehicles are left out; every Singing River store stays', () => {
    const at = (location: string | null) => isMine(readUnit({ ...equinox, dealer: { location } }));
    expect(['Singing River Toyota', 'Singing River Honda', 'Singing River Nissan', 'Singing River CDJR', null].every(at)).toBe(true);
    expect(at('Steve Rayman Chevrolet')).toBe(false);
  });
  it('one plain body type, even when the site puts the trim there', () => {
    expect([['LIMITED CREWMAX 5.5', 'Tundra'], ['XLE', 'RAV4'], ['Trucks', 'F-150'], ['LE', 'Camry'], ['Vans', 'Sienna'], ['Vans', 'Transit-250'], ['5DR PREMIUM PLUS', 'GR Corolla']].map(([b, m]) => bodyOf(b, m))).toEqual(['Truck', 'SUV', 'Truck', 'Car', 'Minivan', 'Van', 'Car']);
  });
});

describe('searching the inventory', () => {
  const lot = [
    readUnit(equinox),
    readUnit({ ...equinox, vin: 'b', stock: 'T2', type: 'New', year: 2027, make: 'Toyota', model: 'Tacoma', trim: 'SR5', body_details: { type: '4X4 DOUBLE CAB' }, pricing: { our_price: 38000 }, mileage: 3, date_in_stock: '2026-12-20' }),
    readUnit({ ...equinox, vin: 'c', stock: 'H3', year: 2020, make: 'Honda', model: 'Civic', trim: 'LX', body_details: { type: 'Cars' }, pricing: { our_price: 0 }, mileage: 88000, date_in_stock: '2026-12-01' }),
  ];
  const find = (p = {}) => findUnits(lot, { query: '', page: 0, index: '', filters: {}, ...p });
  it('finds by words, stock number or VIN; filters; sorts with no-price last', () => {
    expect(find({ query: 'tacoma new' }).units.map((u) => u.id)).toEqual(['b']);
    expect(find({ query: 'ns171390' }).nbHits).toBe(1);
    expect(find({ filters: { condition: 'Used', make: 'Honda' } }).units.map((u) => u.id)).toEqual(['c']);
    expect(find().units.map((u) => u.id)).toEqual(['b', 'c', VIN]);
    expect(find({ index: 'low' }).units.map((u) => u.id)).toEqual([VIN, 'b', 'c']);
    expect(find({ perPage: 2, page: 1 })).toMatchObject({ nbHits: 3, nbPages: 2, page: 1 });
  });
  it('offers the filters with a choice, and keeps one you picked so you can undo it', () => {
    expect(usefulFacets(find().facets).map((f) => f.label)).toEqual(['New / used', 'Make', 'Body', 'Year']);
    const filters = { make: 'Honda' };
    expect(usefulFacets(find({ filters }).facets, filters).map((f) => f.name)).toEqual(['make']);
  });
});

describe('Refresh: what changed on the website', async () => {
  const { diffInventory, snapshotOf } = await import('../src/crm/inventory');
  const unit = (id: string, price: number | null) => ({ id, title: `Unit ${id}`, stock: `S${id}`, price }) as never;
  it('finds new units, units gone from the website and price changes', () => {
    const before = snapshotOf([unit('a', 5699), unit('b', 11999), unit('c', 7499)], 'Singing River Toyota');
    const c = diffInventory(before, [unit('a', 5699), unit('b', 11499), unit('d', 3999)])!;
    expect(c.added.map((u: { id: string }) => u.id)).toEqual(['d']);
    expect(c.gone.map((g) => g.id)).toEqual(['c']);
    expect(c.repriced.map((r) => [r.from, r.to])).toEqual([[11999, 11499]]);
    expect(c.total).toBe(3);
  });
  it('the first refresh has nothing to compare with', () => {
    expect(diffInventory(null, [unit('a', 1)])).toBeNull();
  });
});

describe('Inventory: only units not on Facebook yet', async () => {
  const { onFacebook, onSites } = await import('../src/crm/inventory');
  const all = { units: Array.from({ length: 30 }, (_, i) => ({ id: `u${i}` })) as never[], nbHits: 30, page: 0, nbPages: 1, facets: {} };
  const listed = { u0: { at: 'x' }, u5: { at: 'x' }, u29: { at: 'x' } };
  it('leaves out the listed ones and pages the rest', () => {
    const p0 = onFacebook(all, listed, 'not', 0);
    expect(p0.nbHits).toBe(27);
    expect(p0.nbPages).toBe(2);
    expect(p0.units.map((h: { id: string }) => h.id)).not.toContain('u0');
    expect(onFacebook(all, listed, 'not', 1).units).toHaveLength(3);
    expect(onFacebook(all, listed, 'listed', 0).units.map((h: { id: string }) => h.id)).toEqual(['u0', 'u5', 'u29']);
    // OfferUp on its own, and both filters together.
    const offered = { u5: {}, u7: {} };
    expect(onSites(all, [{ listed, want: 'all' }, { listed: offered, want: 'listed' }], 0).units.map((h: { id: string }) => h.id)).toEqual(['u5', 'u7']);
    expect(onSites(all, [{ listed, want: 'listed' }, { listed: offered, want: 'listed' }], 0).units.map((h: { id: string }) => h.id)).toEqual(['u5']);
    expect(onSites(all, [{ listed, want: 'listed' }, { listed: offered, want: 'not' }], 0).units.map((h: { id: string }) => h.id)).toEqual(['u0', 'u29']);
    expect(onSites(all, [{ listed, want: 'not' }, { listed: offered, want: 'not' }], 0).nbHits).toBe(all.units.length - 4);
    expect(onSites(all, [{ listed, want: 'all' }, { listed: offered, want: 'all' }], 0).nbHits).toBe(all.units.length);
  });
});

describe('eBay', async () => {
  const { whereListed } = await import('../src/pages/Inventory');
  it('the inventory header says where units are (and are not) listed, eBay included', () => {
    expect(whereListed('all', 'all', 'not')).toBe('not on eBay yet');
    expect(whereListed('listed', 'all', 'not')).toBe('on Facebook, not on eBay yet');
    expect(whereListed('all', 'all')).toBe('units');
  });
});

describe('custom units (not on the website yet)', async () => {
  const { toUnit, isCustom, matchesSearch, newCustomId } = await import('../src/crm/customUnits');
  const { toListing } = await import('../src/crm/lister');
  const c = { id: newCustomId(), year: '2027', make: 'Polaris', model: 'Ranger 500', condition: 'New' as const, type: 'Regular Cab', color: 'Stealth Gray', price: 9999, msrp: null, stock: '', vin: '', miles: null, about: 'Work-ready mid-size UTV.', createdAt: '2026-11-19T00:00:00Z' };
  it('becomes an inventory unit you can list (photos come from Add your own photos)', () => {
    const u = toUnit(c, 'Singing River Toyota');
    expect(isCustom(u)).toBe(true);
    expect(u.title).toBe('2027 Polaris Ranger 500');
    expect(u.photos).toEqual([]);
    expect((u.raw as unknown as { LongDescription: string }).LongDescription).toBe('Work-ready mid-size UTV.');
    const l = toListing(u, ['data:image/jpeg;base64,AAAA'], 'x');
    expect(l.photos).toEqual(['upload:0']);
    expect([l.year, l.make, l.model, l.price, l.color]).toEqual(['2027', 'Polaris', 'Ranger 500', 9999, 'Stealth Gray']);
  });
  it('matches the inventory search', () => {
    const u = toUnit(c);
    expect(matchesSearch(u, 'ranger 500')).toBe(true);
    expect(matchesSearch(u, 'stealth')).toBe(true);
    expect(matchesSearch(u, 'sportsman')).toBe(false);
    expect(matchesSearch(u, '')).toBe(true);
  });
});

