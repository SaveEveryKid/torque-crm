import { describe, expect, it } from 'vitest';
import { buildCaption, CAPTION_MAX, COPY_GAP, countHashtags, DAY, findDuplicate, fitInside, hashtagsFor, igFrame, MINUTE, nextCopyAt, stripHashtags } from './igRules';

const DESC = 'NO DEALER FEES · Est. monthly payments of $389* · In stock in Florence\nMessage me for out-the-door price.\n\nByron Green · Shoals Outdoor Sports';

describe('Instagram caption', () => {
  it('is the description exactly, a blank line, then exactly 5 hashtags', () => {
    const c = buildCaption(DESC, '2026 Polaris Ranger Crew XP 1000');
    expect(c).toBe(`${DESC}\n\n#polaris #polarisranger #sxs #florenceal #theshoals`);
    expect(countHashtags(c)).toBe(5);
  });

  it('picks the model tag from the title', () => {
    expect(hashtagsFor('2025 Polaris RZR XP 4 1000')[1]).toBe('#polarisrzr');
    expect(hashtagsFor('2026 Polaris General XP 1000')[1]).toBe('#polarisgeneral');
    expect(hashtagsFor('2025 Polaris Sportsman 570')[1]).toBe('#polarissportsman');
    expect(hashtagsFor('2026 Polaris Ranger 570')[1]).toBe('#polarisranger');
    expect(hashtagsFor('2024 Can-Am Defender')[1]).toBe('#polaris');
  });

  it('drops the description’s own hashtags so there are still exactly 5', () => {
    const withTags = `${DESC}\nGreat for hunting #hunting #farm\n#utv #sidebyside #polaris`;
    const c = buildCaption(withTags, '2026 Polaris RZR Trail S');
    expect(countHashtags(c)).toBe(5);
    expect(c).toBe(`${DESC}\nGreat for hunting\n\n#polaris #polarisrzr #sxs #florenceal #theshoals`);
  });

  it('leaves # that isn’t a hashtag alone, and changes nothing else', () => {
    expect(stripHashtags('Stock #R1234 · Unit # 5 · #1 seller')).toBe('Stock R1234 · Unit # 5 · #1 seller');
    expect(countHashtags(buildCaption('Stock #R1234', '2026 Polaris Ranger'))).toBe(5);
    expect(stripHashtags('Call 256-555-2143 & ask for Byron')).toBe('Call 256-555-2143 & ask for Byron');
    expect(stripHashtags('Price: $12,999 obo')).toBe('Price: $12,999 obo');
  });

  it('never adds a link or a price', () => {
    const c = buildCaption('Clean unit, ready to ride.', '2026 Polaris Ranger 1000');
    expect(c).not.toMatch(/https?:|www\.|ridewithbyron|\$/i);
  });

  it('stays inside Instagram’s 2,200 characters, keeping all 5 tags', () => {
    const c = buildCaption('x'.repeat(5000), '2026 Polaris General');
    expect(c.length).toBeLessThanOrEqual(CAPTION_MAX);
    expect(c.endsWith('#polaris #polarisgeneral #sxs #florenceal #theshoals')).toBe(true);
    expect(countHashtags(c)).toBe(5);
  });
});

describe('Instagram duplicates', () => {
  const posts = [
    { id: 'a', status: 'published', fbListingId: '111', unitId: 'u1', stock: 'R-100' },
    { id: 'b', status: 'queued', fbListingId: '222', unitId: null, stock: null },
    { id: 'c', status: 'failed', fbListingId: '333', unitId: 'u3', stock: 'R300' },
  ];

  it('matches by Facebook listing ID', () => expect(findDuplicate({ fbListingId: '222' }, posts)?.id).toBe('b'));
  it('matches by unit', () => expect(findDuplicate({ fbListingId: '999', unitId: 'u1' }, posts)?.id).toBe('a'));
  it('matches by stock number, ignoring case and dashes', () => expect(findDuplicate({ stock: 'r100' }, posts)?.id).toBe('a'));
  it('ignores failed posts (they can be tried again)', () => expect(findDuplicate({ fbListingId: '333', unitId: 'u3', stock: 'R300' }, posts)).toBeNull());
  it('blank keys never match', () => expect(findDuplicate({ fbListingId: '', unitId: '', stock: '' }, [{ id: 'x', status: 'queued', fbListingId: '', unitId: '', stock: '' }])).toBeNull());
});

describe('copy queue spacing', () => {
  const now = 1_800_000_000_000;

  it('goes right away when nothing has posted', () => expect(nextCopyAt([], now)).toBe(now));

  it('waits 20 minutes after the last post', () => {
    expect(nextCopyAt([now - 5 * MINUTE], now)).toBe(now + 15 * MINUTE);
    expect(nextCopyAt([now - 25 * MINUTE], now)).toBe(now);
  });

  it('allows no more than 15 in 24 hours', () => {
    const starts = Array.from({ length: 15 }, (_, i) => now - 20 * 60 * MINUTE + i * 30 * MINUTE); // 15 posts, the last 13 hours ago
    expect(nextCopyAt(starts, now)).toBe(starts[0] + DAY);
    expect(nextCopyAt(starts.slice(1), now)).toBe(now); // 14 in the day, 20 minutes passed
  });

  it('forgets posts older than a day', () => {
    expect(nextCopyAt(Array.from({ length: 30 }, (_, i) => now - DAY - i * MINUTE), now)).toBe(now);
  });

  it('a queue of 20 posts spaced by the rules is never closer than 20 minutes or more than 15 a day', () => {
    const starts: number[] = [];
    let t = now;
    for (let i = 0; i < 20; i++) {
      t = nextCopyAt(starts, t);
      starts.push(t);
    }
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(COPY_GAP);
    for (const s of starts) expect(starts.filter((x) => x >= s && x < s + DAY).length).toBeLessThanOrEqual(15);
  });
});

describe('photo shape', () => {
  it('keeps a shape Instagram allows, never wider than 1440', () => {
    expect(igFrame(4000, 3000)).toEqual({ width: 1440, height: 1080 });
    expect(igFrame(1000, 2000)).toEqual({ width: 1000, height: 1250 }); // tall → 4:5
    expect(igFrame(3000, 1000)).toEqual({ width: 1440, height: 754 }); // very wide → 1.91:1
  });

  it('pads, never crops', () => {
    const f = fitInside(1000, 2000, 1000, 1250);
    expect(f.height).toBe(1250);
    expect(f.width).toBe(625);
    expect(f.x).toBe(187);
    const g = fitInside(4000, 3000, 1440, 1800);
    expect(g).toEqual({ x: 0, y: 360, width: 1440, height: 1080 });
  });
});
