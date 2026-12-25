import { describe, expect, it } from 'vitest';
import { isDealerPhoto, parseSiteSearch } from './dealer';

describe("the dealer's page (Torque's server)", () => {
  const page = (s: string) => `<script>/* <![CDATA[ */ var SEARCH_SERVICE = ${s}; /* ]]> */</script>`;
  it('finds the inventory service and its public key', () => {
    const want = { url: 'https://websites-search.api.carscommerce.inc/api/v1/listings/606/search', apiKey: 'abc123' };
    expect(parseSiteSearch(page('{"apiUrl":"https://websites-search.api.carscommerce.inc","ccid":"606","enabled":"1","apiKey":"abc123","x":{"y":1}}'))).toEqual(want);
    expect(parseSiteSearch(page('{"apiUrl":"https:\\/\\/websites-search.api.carscommerce.inc","ccid":606,"apiKey":"abc123"}'))).toEqual(want);
  });
  it('only reads photos from the places the site keeps them', () => {
    expect(isDealerPhoto('https://vehicle-images.carscommerce.inc/a/VIN/1.webp')).toBe(true);
    expect(isDealerPhoto('https://delivery.via.assetscs.toyota.com/x.png')).toBe(true);
    for (const bad of ['http://vehicle-images.carscommerce.inc/1.webp', 'https://vehicle-images.carscommerce.inc.evil.com/1.webp', 'https://x@portphotos.setoyota.com/', 'https://127.0.0.1/', 'nope']) expect(isDealerPhoto(bad)).toBe(false);
  });
  it('says so when it is gone, and never sends the key anywhere else', () => {
    expect(() => parseSiteSearch('<html></html>')).toThrow(/Couldn't find/);
    expect(() => parseSiteSearch(page('{"apiUrl":"https://evil.example","ccid":"606","apiKey":"abc123"}'))).toThrow(/Couldn't find/);
  });
});
