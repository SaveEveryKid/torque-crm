import { describe, expect, it } from 'vitest';
import { parseSiteSearch } from './dealer';

describe("the dealer's page (Torque's server)", () => {
  const page = (s: string) => `<script>/* <![CDATA[ */ var SEARCH_SERVICE = ${s}; /* ]]> */</script>`;
  it('finds the inventory service and its public key', () => {
    const want = { url: 'https://websites-search.api.carscommerce.inc/api/v1/listings/606/search', apiKey: 'abc123' };
    expect(parseSiteSearch(page('{"apiUrl":"https://websites-search.api.carscommerce.inc","ccid":"606","enabled":"1","apiKey":"abc123","x":{"y":1}}'))).toEqual(want);
    expect(parseSiteSearch(page('{"apiUrl":"https:\\/\\/websites-search.api.carscommerce.inc","ccid":606,"apiKey":"abc123"}'))).toEqual(want);
  });
  it('says so when it is gone, and never sends the key anywhere else', () => {
    expect(() => parseSiteSearch('<html></html>')).toThrow(/Couldn't find/);
    expect(() => parseSiteSearch(page('{"apiUrl":"https://evil.example","ccid":"606","apiKey":"abc123"}'))).toThrow(/Couldn't find/);
  });
});
