import { describe, expect, it } from 'vitest';
import { readUnit } from '../src/crm/inventory';
import { candidates, groupOf, interview, matchPrompt, readPicks, specsFor, wantedGroups } from '../src/crm/matcher';
import { DEFAULT_SETTINGS } from '../src/crm/types';

const car = (id: string, year: number, make: string, model: string, trim: string, body: string, price: number, type = 'Used') => readUnit({ vin: id, year, make, model, trim, type, body_details: { type: body }, pricing: { our_price: price }, mileage: type === 'Used' ? 40000 : 0, mechanical: { drivetrain: '4WD' } });
const lot = [
  car('t1', 2027, 'Toyota', 'Tacoma', 'SR5', 'Truck', 38000, 'New'),
  car('t2', 2027, 'Toyota', 'Tacoma', 'SR5', 'Truck', 38000, 'New'),
  car('t3', 2020, 'Ford', 'F-150', 'XLT', 'Crew Cab Pickup', 27000),
  car('s1', 2022, 'Chevrolet', 'Equinox', 'LS', 'SUVs', 14391),
  car('c1', 2021, 'Honda', 'Civic', 'LX', 'Cars', 16000),
  car('v1', 2023, 'Toyota', 'Sienna', 'LE', 'Minivan', 33000),
];
const none = { use: '', tags: [] as string[], riders: '', budget: '' };

describe('finding the right vehicle', () => {
  it('sorts the lot, and the interview decides what to look at', () => {
    expect(lot.map(groupOf)).toEqual(['truck', 'truck', 'truck', 'suv', 'car', 'van']);
    expect(wantedGroups({ ...none, use: 'pulls a trailer to job sites' })).toEqual(['truck']);
    expect(wantedGroups({ ...none, tags: ['Commuting'] })).toEqual(['car', 'suv']);
    expect(wantedGroups(none)).toHaveLength(4);
  });
  it('new ones of the same trim share a line; used ones are each their own', () => {
    const list = candidates(lot, { ...none, use: 'towing' });
    expect(list).toHaveLength(2);
    expect(list[0].line).toMatch(/2027 Toyota Tacoma SR5.*2 in stock/);
    expect(specsFor(lot[2])).toBe('40,000 mi, 4WD');
  });
  it('a budget narrows it, but never below 3', () => {
    expect(candidates(lot, { ...none, budget: '$5,000' }).length).toBeGreaterThanOrEqual(3);
    expect(candidates(lot, { ...none, budget: '$30,000' }).map((x) => x.unit.id)).toEqual(['t3', 's1', 'c1', 'v1']);
  });
  it("reads Claude's picks", () => {
    const list = candidates(lot, none);
    const r = readPicks({ text: 'U2\nU1\nU99', emailBody: 'U2 — Room for the crew.', why: 'Work.' }, list);
    expect(r.picks.map((p) => p.unit.id)).toEqual([list[1].unit.id, list[0].unit.id]);
    expect(r.picks[0].reason).toBe('Room for the crew.');
  });
  it('the prompt is for this store, and the interview has no blanks', () => {
    expect(matchPrompt(DEFAULT_SETTINGS)).toMatch(/Singing River Toyota/);
    expect(matchPrompt(DEFAULT_SETTINGS)).not.toMatch(/atv|side-by|mow/i);
    expect(interview({ ...none, use: 'work' })).toBe("What they'll use it for: work");
  });
});
