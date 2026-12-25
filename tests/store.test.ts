import { describe, expect, it } from 'vitest';
import { systemPrompt } from '../src/core/ai/followUp';
import { replyPrompt } from '../src/core/ai/replyHelper';
import { shortVehicle } from '../src/core/analysis/opener';
import { DEFAULT_SETTINGS } from '../src/crm/types';
import { writerOf } from '../src/crm/ai';

describe('Claude knows this is a Toyota store', () => {
  const w = writerOf(DEFAULT_SETTINGS);

  it('says what the store sells and never talks powersports', () => {
    for (const p of [systemPrompt(w), replyPrompt(w)]) {
      expect(p).toMatch(/Singing River Toyota sells new Toyota/);
      expect(p).not.toMatch(/ATV|side-by-side|four-wheeler|Polaris|Shoals Outdoor/i);
    }
  });

  it('still fits the dialer limit', () => {
    expect(systemPrompt(w).length).toBeLessThan(8000);
  });

  it('short names for powersports units', () => {
    expect(shortVehicle('2025 Yamaha Grizzly 700 EPS')).toBe('the Grizzly');
    expect(shortVehicle('New 2024 Can-Am Defender HD9')).toBe('the Defender');
    expect(shortVehicle('')).toBe('the one you asked about');
  });
});
