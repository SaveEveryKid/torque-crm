import { describe, expect, it } from 'vitest';
import { readUnit, usefulFacets, type Hit } from '../src/crm/inventory';

const VIN = '3GNAXHEV0NS171390';
export const equinox = {
  objectID: 'x1', year: 2022, make: 'Chevrolet', model: 'Equinox', trim: 'LS', type: 'Used', body: 'SUVs', price: 14391, msrp: 15261, stock: 'NS171390', vin: VIN,
  ext_color: 'Silver Ice Metallic', int_color: 'Black', fueltype: 'Gasoline Fuel', miles: 98000, Location: 'Singing River Toyota',
  thumbnail: `https://vehicle-images.carscommerce.inc/1680-1/${VIN}/thumbnails/large/8c51.webp`,
  link: `https://www.singingrivertoyota.com/inventory/used-2022-chevrolet-equinox-ls-fwd-4d-sport-utility-${VIN.toLowerCase()}/`,
} as unknown as Hit;

describe('a Singing River Toyota vehicle', () => {
  it('reads the vehicle, with the advertised price and retail next to it', () => {
    expect(readUnit(equinox)).toMatchObject({ title: '2022 Chevrolet Equinox LS', year: '2022', make: 'Chevrolet', model: 'Equinox LS', condition: 'Used', type: 'SUVs', price: 14391, msrp: 15261, stock: 'NS171390', vin: VIN, usage: '98,000 mi', location: 'Singing River Toyota' });
  });
  it('uses the full-size photo; the "no photo" picture is not a photo', () => {
    expect(readUnit(equinox).image).toBe(`https://vehicle-images.carscommerce.inc/1680-1/${VIN}/8c51.webp`);
    expect(readUnit({ ...equinox, thumbnail: 'https://www.singingrivertoyota.com/wp-content/plugins/x/img/notfound.jpg' } as Hit).photos).toEqual([]);
  });
  it('a price that says "Call" falls back to MSRP, or none', () => {
    expect(readUnit({ ...equinox, price: 'Please call' } as Hit).price).toBe(15261);
    expect(readUnit({ ...equinox, price: '', msrp: 0 } as Hit).price).toBeNull();
  });
  it('filters: new/used, make, model, body and year', () => {
    expect(usefulFacets({ type: { New: 200, Used: 300 }, make: { Toyota: 9, Kia: 2 }, year: { '2021': 1, '2026': 4 }, ext_color: { Red: 1, Blue: 2 } }).map((f) => [f.name, f.label])).toEqual([['type', 'New / used'], ['make', 'Make'], ['year', 'Year']]);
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
  const all = { hits: Array.from({ length: 30 }, (_, i) => ({ objectID: `u${i}` })), nbHits: 30, page: 0, nbPages: 1, facets: {} };
  const listed = { u0: { at: 'x' }, u5: { at: 'x' }, u29: { at: 'x' } };
  it('leaves out the listed ones and pages the rest', () => {
    const p0 = onFacebook(all, listed, 'not', 0);
    expect(p0.nbHits).toBe(27);
    expect(p0.nbPages).toBe(2);
    expect(p0.hits.map((h) => h.objectID)).not.toContain('u0');
    expect(onFacebook(all, listed, 'not', 1).hits).toHaveLength(3);
    expect(onFacebook(all, listed, 'listed', 0).hits.map((h) => h.objectID)).toEqual(['u0', 'u5', 'u29']);
    // OfferUp on its own, and both filters together.
    const offered = { u5: {}, u7: {} };
    expect(onSites(all, [{ listed, want: 'all' }, { listed: offered, want: 'listed' }], 0).hits.map((h) => h.objectID)).toEqual(['u5', 'u7']);
    expect(onSites(all, [{ listed, want: 'listed' }, { listed: offered, want: 'listed' }], 0).hits.map((h) => h.objectID)).toEqual(['u5']);
    expect(onSites(all, [{ listed, want: 'listed' }, { listed: offered, want: 'not' }], 0).hits.map((h) => h.objectID)).toEqual(['u0', 'u29']);
    expect(onSites(all, [{ listed, want: 'not' }, { listed: offered, want: 'not' }], 0).nbHits).toBe(all.hits.length - 4);
    expect(onSites(all, [{ listed, want: 'all' }, { listed: offered, want: 'all' }], 0).nbHits).toBe(all.hits.length);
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

