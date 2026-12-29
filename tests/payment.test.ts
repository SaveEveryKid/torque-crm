import { describe, expect, it } from 'vitest';
import { bandFor, coverText, monthlyPayment, paymentLine, readNumber } from '../src/crm/payment';

describe('the payment on the cover photo', () => {
  const t = { down: 2000, apr: 7.9, months: 72 };
  it('says exactly what Byron asked for', () => {
    expect(coverText(299)).toBe('As low as $299 per month W.A.C.');
    expect(coverText(1049)).toBe('As low as $1,049 per month W.A.C.');
  });
  it('works out the payment, rounded up, and never guesses', () => {
    // 18,000 at 6% for 60 months is 347.99.
    expect(monthlyPayment(18000, { down: 0, apr: 6, months: 60 })).toBe(348);
    expect(monthlyPayment(12000, { down: 0, apr: 0, months: 48 })).toBe(250);
    expect(monthlyPayment(null, t)).toBeNull();
    expect(monthlyPayment(18000, { ...t, apr: null })).toBeNull();
    expect(monthlyPayment(1500, t)).toBeNull();
    expect([readNumber('$1,500'), readNumber('7.9%'), readNumber(''), readNumber('abc')]).toEqual([1500, 7.9, null, null]);
  });
  it('puts the terms in the description, only when they are filled in', () => {
    expect(paymentLine(299, t)).toContain('Based on 72 months at 7.9% APR with $2,000 down');
    expect(paymentLine(299, { ...t, months: null })).not.toContain('Based on');
    expect(paymentLine(null, t)).toBe('');
  });
  it('keeps the band inside the square Facebook shows', () => {
    for (const [w, h] of [[1333, 785], [1024, 768], [2048, 1536], [1000, 1000], [1536, 2048], [768, 1024]]) {
      const b = bandFor(w, h);
      const side = Math.min(w, b.height);
      const top = (b.height - side) / 2;
      expect(b.y).toBeGreaterThanOrEqual(top);
      expect(b.y + b.band).toBeLessThanOrEqual(top + side + 1);
      expect(b.room).toBeLessThanOrEqual(side);
    }
  });
});
