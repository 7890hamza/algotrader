/**
 * Futures vs Hyperliquid perp: where each one is, and how far the perp is from its usual spot.
 *
 * ES sits about 20-25 points above the SP500 perp (and NQ above XYZ100) all day: futures carry a
 * premium over the cash index, the perp follows the cash index. That gap is not lag. "Normal gap" is
 * the median of (futures - perp) over the last 120 one-minute bars both traded; lag is today's gap
 * minus that. The same rule runs in hyperliquid-service's /compare, so agents read the same number.
 */
import { NAP_TWIN, type Bar } from '@/utils/cmeNap';

export const PERP_TWIN = NAP_TWIN; // ES / MES -> SP500, NQ / MNQ -> XYZ100
export const NORMAL_WINDOW_MIN = 120;
export const MIN_MATCHED = 10;

/** Colors: futures line yellow; each perp its own color. */
export const FUT_COLOR = '#f5c518';
export const PERP_COLOR: Record<string, string> = { SP500: '#38c6f4', XYZ100: '#ff5fd2' };
export const GAP_COLOR = '#9d7bff';

/** Under this many points the two are in step (about 4 ticks of ES, 4 points of NQ). */
export const IN_SYNC_PTS: Record<string, number> = { SP500: 1, XYZ100: 4 };

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Median of futures - perp over the minutes both have, or null with fewer than MIN_MATCHED. */
export function normalGap(fut: readonly Bar[], perp: readonly Bar[]): { normal: number; n: number } | null {
  const p = new Map(perp.map((b) => [b.t, b.c]));
  const gaps: number[] = [];
  for (const b of fut) { const c = p.get(b.t); if (c !== undefined) gaps.push(b.c - c); }
  if (gaps.length < MIN_MATCHED) return null;
  return { normal: median(gaps), n: gaps.length };
}

export interface GapNow { futPx: number; perpPx: number; gap: number; normal: number; lag: number }

/** Today's gap against the normal one. lag > 0: perp sits below its usual spot (futures ahead going up). */
export function gapNow(futPx: number, perpPx: number, normal: number): GapNow {
  const gap = futPx - perpPx;
  return { futPx, perpPx, gap, normal, lag: gap - normal };
}

/** Plain words for the purple I. */
export function lagText(g: GapNow, twin: string): string {
  const a = Math.abs(g.lag).toFixed(2);
  if (Math.abs(g.lag) < (IN_SYNC_PTS[twin] ?? 1)) return `in step · perp ${g.lag >= 0 ? '−' : '+'}${a} pts from normal`;
  return g.lag > 0 ? `perp ${a} pts below normal · futures ahead ▲` : `perp ${a} pts above normal · futures ahead ▼`;
}

/** Hyperliquid candle size for a chart timeframe in minutes (null when there is none). */
export function hlInterval(minutes: number): string | null {
  return ({ 1: '1m', 3: '3m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 1440: '1d' } as Record<number, string>)[minutes] ?? null;
}
