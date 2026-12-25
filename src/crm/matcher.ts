import { completeFor } from './ai';
import { allUnits, money, toVehicleRef, type Unit } from './inventory';
import type { Customer, Settings, VehicleRef } from './types';

/**
 * FIND THE RIGHT UNIT: from the customer interview (what they'll use it for,
 * riders, budget), Claude picks the 3 in-stock units that fit best, with a
 * plain reason for each. Claude only sees one line per model from the live
 * inventory, never the customer's
 * name or number.
 */
export interface Needs {
  use: string;
  tags: string[];
  riders: string;
  budget: string;
}

export interface Match {
  at: string;
  summary: string;
  picks: { v: VehicleRef; reason: string; inStock: number }[];
}

export const USE_TAGS = ['Family', 'Commuting', 'Work truck', 'Towing', 'First car', 'Good on gas', 'Road trips', '3rd row', '4x4 / off-road', 'Student'];

type Group = 'truck' | 'suv' | 'van' | 'car';

/** What kind of vehicle this is: the website's body type, then its name. */
export function groupOf(u: Unit): Group {
  for (const t of [(u.type ?? '').toLowerCase(), u.title.toLowerCase()]) {
    if (/minivan|\bvans?\b|sienna|odyssey|pacifica|carnival|transit|caravan/.test(t)) return 'van';
    if (/truck|pickup|\bcab\b|supercrew|tacoma|tundra|f-?[1-3]50|silverado|sierra|\bram\b|ranger|colorado|canyon|frontier|titan|ridgeline|gladiator|maverick/.test(t)) return 'truck';
    if (/suv|sport utility|crossover|rav4|highlander|4runner|sequoia|land cruiser|venza|corolla cross|bz/.test(t)) return 'suv';
    if (/sedan|coupe|hatch|convertible|wagon|\bcars?\b/.test(t)) return 'car';
  }
  return 'car';
}

/** Which kinds the interview points to (everything if nothing says so). */
export function wantedGroups(n: Needs): Group[] {
  const t = `${n.use} ${n.tags.join(' ')} ${n.riders}`.toLowerCase();
  const g: Group[] = [];
  if (/truck|pickup|haul|\btow|trailer|bed\b|farm|job ?site|tacoma|tundra/.test(t)) g.push('truck');
  if (/suv|crossover|family|kids|3rd row|third row|4x4|awd|off-road|snow|road trip|rav4|highlander|4runner/.test(t)) g.push('suv');
  if (/\bvan\b|minivan|sienna|3rd row|third row|car ?seats?/.test(t)) g.push('van');
  if (/commut|first car|student|good on gas|mpg|gas mileage|sedan|\bcar\b|camry|corolla|prius/.test(t)) g.push('car');
  // Good on gas and commuting also fit the smaller SUVs.
  if (g.length === 1 && g[0] === 'car') g.push('suv');
  return g.length ? [...new Set(g)] : ['truck', 'suv', 'van', 'car'];
}

/** What the website says about it, short. */
export function specsFor(u: Unit): string {
  const m = (u.raw.mechanical ?? {}) as Record<string, unknown>;
  const get = (k: string) => (typeof m[k] === 'string' ? (m[k] as string).trim() : '');
  return [u.usage, get('drivetrain'), get('engine'), u.fuel, m.highway_mpg ? `${m.city_mpg}/${m.highway_mpg} mpg` : ''].filter(Boolean).join(', ').slice(0, 120);
}

/** One line per model (with how many are in stock), the right kinds only, small enough to send. */
export function candidates(units: Unit[], needs: Needs, max = 140): { line: string; unit: Unit; count: number }[] {
  const groups = wantedGroups(needs);
  // If none of that kind is on the lot, look at everything: the closest is still worth showing.
  const pool = units.some((u) => groups.includes(groupOf(u))) ? units.filter((u) => groups.includes(groupOf(u))) : units;
  const byModel = new Map<string, { unit: Unit; count: number }>();
  for (const u of pool) {
    // New ones of the same model and trim are one line; every used one is its own.
    const key = /^new$/i.test(u.condition ?? '') ? u.title.toLowerCase() : u.id;
    const cur = byModel.get(key);
    if (cur) cur.count++;
    else byModel.set(key, { unit: u, count: 1 });
  }
  let list = [...byModel.values()];
  const budget = Number(needs.budget.replace(/[^0-9.]/g, '')) || 0;
  // Prefer units near the budget, but never drop below 3 options: the closest is better than nothing.
  if (budget) {
    const near = list.filter((x) => !x.unit.price || x.unit.price <= budget * 1.15);
    list = near.length >= 3 ? near : list;
  }
  if (list.length > max) {
    // Keep a spread across the lineup rather than the first N.
    const step = list.length / max;
    list = Array.from({ length: max }, (_, i) => list[Math.floor(i * step)]);
  }
  return list.map((x, i) => {
    const u = x.unit;
    const specs = specsFor(u);
    const line = [`U${i + 1}`, u.title, [u.type, u.condition].filter(Boolean).join(', '), u.price ? money(u.price) : '', specs, x.count > 1 ? `${x.count} in stock` : '', u.location ?? '']
      .filter(Boolean)
      .join(' | ');
    return { line, unit: u, count: x.count };
  });
}

export function matchPrompt(s: Settings): string {
  return `You are the product expert at ${s.dealership || 'the dealership'}, which sells ${s.sells || 'cars, trucks and SUVs'}. A salesperson just interviewed a customer at their desk. Pick the THREE in-stock units that come CLOSEST to what this customer wants to accomplish. The perfect unit often isn't on the lot; always pick the three closest anyway, and say honestly where one falls short.

How to pick:
- Fit the USE first (family, commuting, work, towing, off-road), then SIZE (seats, third row, bed), then BUDGET only if one is given (prefer within about 15% of it; with no budget, ignore price).
- Only pick units from the list, by their U-number. Never invent a unit or a spec.
- Three different models, best fit first. When it fits, make it a good / better / best spread.
- For more than 5 people, prefer three rows. Never promise a towing number that isn't in the list.
- If nothing is a perfect fit, still pick the three closest and name the compromise in the reason (e.g. "no third row, but it's the roomiest one in budget").
- Always return three picks (fewer only if the list has fewer than three).

Answer as JSON:
- text: the three U-numbers, one per line, best fit first.
- emailBody: one line per pick, "U12 — why it fits this customer", in plain words a customer would like hearing (one sentence, naming the spec that matters to them).
- emailSubject: "".
- why: one short sentence summing up what this customer needs.
- skip: false. skipReason: "".`;
}

export function interview(n: Needs): string {
  return [
    n.use.trim() && `What they'll use it for: ${n.use.trim()}`,
    n.tags.length && `Uses: ${n.tags.join(', ')}`,
    n.riders.trim() && `Riders / people: ${n.riders.trim()}`,
    n.budget.trim() && `Budget: ${n.budget.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Read Claude's picks back (U-numbers → units, with reasons). */
export function readPicks(raw: unknown, list: { unit: Unit; count: number }[]): { summary: string; picks: { unit: Unit; reason: string; count: number }[] } {
  const d = (raw ?? {}) as { text?: string; emailBody?: string; why?: string };
  const reasons = new Map<number, string>();
  for (const line of String(d.emailBody ?? '').split('\n')) {
    const m = /U(\d+)\s*[—–:-]+\s*(.+)/.exec(line);
    if (m) reasons.set(Number(m[1]), m[2].trim());
  }
  const ids = [...new Set([...String(d.text ?? '').matchAll(/U(\d+)/g)].map((m) => Number(m[1])))].filter((n) => n >= 1 && n <= list.length);
  return { summary: d.why ?? '', picks: ids.slice(0, 3).map((n) => ({ unit: list[n - 1].unit, count: list[n - 1].count, reason: reasons.get(n) ?? '' })) };
}

export async function findMatches(c: Customer, s: Settings, needs: Needs): Promise<Match> {
  if (!interview(needs)) throw new Error('Tell me what they want to do with it first.');
  let list = candidates(await allUnits(), needs);
  if (!list.length) throw new Error('No in-stock units of that kind right now.');
  const system = matchPrompt(s);
  const head = `CUSTOMER INTERVIEW\n${interview(needs)}${c.trade ? `\nTrade: ${c.trade}` : ''}\n\nIN STOCK (one line per model)\n`;
  // Stay inside the dialer's size limit.
  while (system.length + head.length + list.reduce((n, x) => n + x.line.length + 1, 0) > 21_000 && list.length > 20) list = list.slice(0, Math.floor(list.length * 0.8));
  const raw = await completeFor(s)([
    { role: 'system', content: system },
    { role: 'user', content: head + list.map((x) => x.line).join('\n') },
  ]);
  const r = readPicks(raw, list);
  if (!r.picks.length) throw new Error("Claude's answer didn't name any units. Try again.");
  return { at: new Date().toISOString(), summary: r.summary, picks: r.picks.map((p) => ({ v: toVehicleRef(p.unit), reason: p.reason, inStock: p.count })) };
}
