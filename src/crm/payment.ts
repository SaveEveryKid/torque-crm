/**
 * THE PAYMENT ON THE COVER PHOTO: "As low as $299 per month W.A.C." goes on the
 * first photo of a listing (never the others), in a band under the vehicle so
 * nothing is covered. Type the payment, or give the terms and it's worked out.
 * The terms go in the description, because an ad that names a payment has to
 * say what it's based on.
 */
export interface Terms {
  down: number | null;
  apr: number | null;
  months: number | null;
}
export const NO_TERMS: Terms = { down: null, apr: null, months: null };

/** "1,500" → 1500; blank or not a number → null. */
export const readNumber = (s: string): number | null => {
  const t = s.replace(/[$,%\s]/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

export const hasTerms = (t: Terms): boolean => t.down !== null && t.apr !== null && !!t.months;

/** The monthly payment on a price, rounded UP to the dollar (never advertise less than it is). null when it can't be worked out. */
export function monthlyPayment(price: number | null, t: Terms): number | null {
  if (!price || !hasTerms(t)) return null;
  const owed = price - t.down!;
  if (owed <= 0) return null;
  const r = t.apr! / 1200;
  return Math.ceil((r ? (owed * r) / (1 - (1 + r) ** -t.months!) : owed / t.months!) - 1e-6);
}

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

export const coverText = (payment: number): string => `As low as ${usd(payment)} per month W.A.C.`;

/** The payment and what it's based on, for the description. */
export function paymentLine(payment: number | null, t: Terms): string {
  if (!payment) return '';
  const based = hasTerms(t) ? `Based on ${t.months} months at ${t.apr}% APR with ${usd(t.down!)} down, plus tax, title and tag. ` : '';
  return `${coverText(payment)}\n${based}W.A.C. = with approved credit. Your rate, term, down payment and payment may be different.`;
}

/**
 * Where the band goes. Facebook shows covers as a square cut from the middle,
 * so the words always fit inside that square: a wide photo gets the band added
 * underneath; a square or upright one gets it over the bottom of the square.
 */
export function bandFor(w: number, h: number): { height: number; y: number; band: number; room: number } {
  const side = Math.min(w, h);
  const band = Math.round(side * 0.15);
  const under = h + band <= w;
  return { height: under ? h + band : h, y: under ? h : Math.round((h + side) / 2) - band, band, room: side * 0.92 };
}

/** The photo with the payment on it, as a JPEG. */
export async function paymentCover(src: string, payment: number): Promise<string> {
  // A website isn't allowed to read another site's photo, so the dealer's come through Torque's server.
  const res = await fetch(src.startsWith('data:') ? src : `/dealer/photo?url=${encodeURIComponent(src)}`);
  if (!res.ok) throw new Error("The cover photo didn't load, so the payment couldn't be put on it. Pick another photo first or add your own.");
  const photo = await createImageBitmap(await res.blob());
  try {
    const { width: W, height: H } = photo;
    const { height, y, band, room } = bandFor(W, H);
    const c = Object.assign(document.createElement('canvas'), { width: W, height });
    const x = c.getContext('2d')!;
    x.drawImage(photo, 0, 0);
    x.fillStyle = '#111';
    x.fillRect(0, y, W, band);
    const [before, after] = coverText(payment).split(usd(payment));
    const parts = [
      { s: before, big: false },
      { s: usd(payment), big: true },
      { s: after, big: false },
    ];
    const font = (size: number, big: boolean) => `${big ? 800 : 600} ${size * (big ? 1.45 : 1)}px Arial, Helvetica, sans-serif`;
    const widths = (size: number) => parts.map((p) => ((x.font = font(size, p.big)), x.measureText(p.s).width));
    const sum = (a: number[]) => a.reduce((m, n) => m + n, 0);
    const size = Math.min((room / sum(widths(100))) * 100, band * 0.62);
    const ws = widths(size);
    let at = (W - sum(ws)) / 2;
    x.textBaseline = 'alphabetic';
    parts.forEach((p, i) => {
      x.font = font(size, p.big);
      x.fillStyle = p.big ? '#ffd23f' : '#fff';
      x.fillText(p.s, at, y + band / 2 + size * 0.45);
      at += ws[i];
    });
    return c.toDataURL('image/jpeg', 0.92);
  } finally {
    photo.close();
  }
}
