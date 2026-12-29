import type { Unit } from './inventory';

/**
 * WHAT EVERY LISTING SAYS: the vehicle, a short list (miles first, so nobody
 * has to ask), then the same closing lines on every post. The list comes from
 * the store's website; anything it doesn't say is left out, never guessed.
 */
export const DEFAULT_CLOSING = 'Trade-ins welcome. Message me for details or to set up a test drive!';

const field = (o: unknown, k: string): string => {
  const v = o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : null;
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
};

/** "i-FORCE MAX 2.4L 4-Cyl. Turbo Hybrid Powertrain" → "2.4L 4-cyl turbo hybrid". */
export function plainEngine(engine: string, fuel = ''): string {
  const all = `${engine} ${fuel}`;
  const hybrid = /plug.?in/i.test(all) ? 'plug-in hybrid' : /hybrid/i.test(all) && !/mild/i.test(all) ? 'hybrid' : '';
  if (!hybrid && /electric|\bbev\b/i.test(all) && !/gas|mild|hybrid/i.test(all)) return 'Electric';
  const size = /(\d\.\d)\s*-?\s*(?:L\b|T\b|liter)/i.exec(engine)?.[1];
  const layout = /\b([VIH])-?\s?(\d{1,2})\b/.exec(engine);
  const cyl = /\b(\d{1,2})\s*-?\s*cyl/i.exec(engine)?.[1];
  const shape = layout ? (layout[1] === 'V' ? `V${layout[2]}` : layout[1] === 'I' && layout[2] === '6' ? 'inline-6' : `${layout[2]}-cyl`) : cyl ? `${cyl}-cyl` : '';
  const diesel = /diesel/i.test(all);
  const turbo = /turbo|ecoboost|\d\.\dT\b/i.test(engine);
  const kind = [turbo ? 'turbo' : '', diesel ? 'diesel' : ''].filter(Boolean).join(' ');
  return [size && `${size}L`, shape, kind, hybrid].filter(Boolean).join(' ');
}

export function plainDrive(d: string): string {
  if (/4wd|4-?wheel|4x4/i.test(d)) return '4WD';
  if (/awd|all-?wheel/i.test(d)) return 'AWD';
  if (/fwd|front/i.test(d)) return 'Front-wheel drive';
  return /rwd|rear/i.test(d) ? 'Rear-wheel drive' : '';
}

export function plainTransmission(t: string): string {
  if (/auto|cvt|variable|dual.?clutch|dct|shiftronic/i.test(t)) return 'automatic';
  return /manual/i.test(t) ? 'manual' : '';
}

const COLORS: [RegExp, string][] = [
  [/black|ebony|onyx|charcoal/i, 'black'],
  [/gr[ae]y|graphite|ash|slate/i, 'gray'],
  [/white/i, 'white'],
  [/red/i, 'red'],
  [/blue|navy/i, 'blue'],
  [/brown|saddle|mocha|chestnut/i, 'brown'],
  [/beige|tan\b|parchment|almond|cream/i, 'tan'],
  [/silver/i, 'silver'],
  [/green/i, 'green'],
  [/orange/i, 'orange'],
];
/** The website's own plain color, else the first plain color in its fancy name ("Global Black" → "black"), else nothing. */
const plainColor = (generic: string, name: string): string => generic.toLowerCase() || (COLORS.find(([re]) => re.test(name.split('/')[0]))?.[1] ?? '');

const isNew = (u: Pick<Unit, 'condition'>) => /^new$/i.test(u.condition ?? '');

/** The odometer, as a number (null when the website doesn't say). */
export function odometer(u: Unit): number | null {
  const n = Number(field(u.raw, 'mileage')) || Number((u.usage ?? '').replace(/\D/g, ''));
  return n > 0 ? n : null;
}

export function shortSpecs(u: Unit): string[] {
  const mech = u.raw.mechanical;
  const styles = u.raw.styles;
  const miles = odometer(u);
  const engine = plainEngine(field(mech, 'engine'), u.fuel ?? field(mech, 'fuel_type'));
  const gears = plainTransmission(u.transmission ?? '');
  const motor = !engine ? gears.replace(/^./, (c) => c.toUpperCase()) : engine === 'Electric' ? 'All-electric' : [`${engine} engine`, gears].filter(Boolean).join(', ');
  const [city, hwy] = [Number(field(mech, 'city_mpg')), Number(field(mech, 'highway_mpg'))];
  const outside = plainColor(field(styles, 'exterior_color_generic'), u.color ?? '');
  const inside = plainColor(field(styles, 'interior_color_generic'), u.interior ?? '');
  const colors = [outside && `${outside} exterior`, inside && `${inside} interior`].filter(Boolean).join(', ');
  return [
    isNew(u) ? 'Brand new' : miles ? `${miles.toLocaleString('en-US')} miles` : '',
    motor,
    plainDrive(field(mech, 'drivetrain')),
    engine !== 'Electric' && city > 0 && hwy > 0 ? `${city} city / ${hwy} hwy MPG` : '',
    colors.replace(/^./, (c) => c.toUpperCase()),
  ].filter(Boolean);
}

/** The part that's different on each vehicle: its name and the list. */
export const vehiclePart = (u: Unit): string => [u.title, shortSpecs(u).map((s) => `• ${s}`).join('\n')].filter(Boolean).join('\n\n');

/** The closing lines: yours if you saved some, else the standard ones with your first name. */
export const closingText = (saved: string | undefined, name: string): string => saved?.trim() || `${DEFAULT_CLOSING}\n\n– ${name.trim().split(/\s+/)[0] || 'Byron'}`;

export const listingDescription = (u: Unit, closing: string, payment = ''): string => [vehiclePart(u), payment, closing].filter(Boolean).join('\n\n');
