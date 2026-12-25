import { describe, expect, it } from 'vitest';
import { parsePhotos, parseSiteSearch } from './dealer';

const VIN = '3GNAXHEV0NS171390';

describe("the dealer's pages (Torque's server)", () => {
  it('finds the search setup', () => {
    expect(parseSiteSearch('<script>var algoliaConfig = {"appId":"ABC123","apiKeySearch":"k","indexName":"store_production_inventory"};</script>')).toEqual({ appId: 'ABC123', apiKey: 'k', index: 'store_production_inventory' });
    expect(() => parseSiteSearch('<html></html>')).toThrow(/Couldn't find/);
  });
  it("only this vehicle's full-size photos, once each, in order", () => {
    const h = 'https://vehicle-images.carscommerce.inc';
    const html = `<img src="${h}/a/${VIN}/1.webp?w=9"><img src="${h}/a/${VIN}/thumbnails/large/1.webp"><script>{"u":"${`${h}/b/${VIN}/2.webp`.replace(/\//g, '\\/')}","v":"${h}/a/${VIN}/1.webp"}</script><img src="${h}/c/OTHERVIN000000000/9.webp">`;
    expect(parsePhotos(html, VIN.toLowerCase())).toEqual([`${h}/a/${VIN}/1.webp`, `${h}/b/${VIN}/2.webp`]);
  });
});
