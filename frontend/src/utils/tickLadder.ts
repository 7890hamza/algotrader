/** Ticks: the smallest step price can take. ES / NQ and their micros move in 0.25-point steps. */

export const TICK_COLOR = { up: '#26a69a', down: '#ef5350', open: '#9d7bff', rung: 'rgba(255,255,255,0.16)', point: 'rgba(255,255,255,0.42)' };

/** Price step for the symbol (0.25 for ES, MES, NQ, MNQ); null when unknown. */
export function tickSize(symbol: string | null, minMove: number | null = null): number | null {
  const s = (symbol ?? '').toUpperCase();
  if (/^(MES|MNQ|ES|NQ)/.test(s)) return 0.25;
  return minMove && minMove > 0 ? minMove : null;
}

/** Dollars one tick is worth per contract. */
export function tickDollars(symbol: string | null): { label: string; usd: number }[] {
  const s = (symbol ?? '').toUpperCase();
  if (s.startsWith('MES')) return [{ label: 'MES', usd: 1.25 }];
  if (s.startsWith('MNQ')) return [{ label: 'MNQ', usd: 0.5 }];
  if (s.startsWith('ES')) return [{ label: 'ES', usd: 12.5 }, { label: 'MES', usd: 1.25 }];
  if (s.startsWith('NQ')) return [{ label: 'NQ', usd: 5 }, { label: 'MNQ', usd: 0.5 }];
  return [];
}

/** Whole ticks from a to b (b above a is positive). */
export function ticksBetween(a: number, b: number, tick: number): number {
  return Math.round((b - a) / tick);
}

/** "$150.00 ES · $15.00 MES" for a number of ticks. */
export function tickMoney(ticks: number, symbol: string | null): string {
  return tickDollars(symbol).map((v) => `$${(Math.abs(ticks) * v.usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${v.label}`).join(' · ');
}

export interface TickStep { ticks: number; t: number }

/**
 * The tick trail: every time the live price changes, how many ticks it stepped (+ up, − down).
 * Prices arrive about four times a second, so two ticks inside one update show as one 2-tick step.
 */
export class TickTape {
  steps: TickStep[] = [];
  private last: number | null = null;
  constructor(private readonly max = 40) {}

  reset(): void { this.steps = []; this.last = null; }

  /** Feed the latest price; returns the step it made (0 = no change). */
  push(price: number, tick: number, t = Date.now()): number {
    if (this.last === null) { this.last = price; return 0; }
    const n = ticksBetween(this.last, price, tick);
    if (n === 0) return 0;
    this.last = price;
    this.steps.push({ ticks: n, t });
    if (this.steps.length > this.max) this.steps.splice(0, this.steps.length - this.max);
    return n;
  }

  /** Up and down ticks counted over the trail. */
  counts(): { up: number; down: number } {
    let up = 0; let down = 0;
    for (const s of this.steps) { if (s.ticks > 0) up += s.ticks; else down -= s.ticks; }
    return { up, down };
  }
}
