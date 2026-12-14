/**
 * Chart drawings (TradingView-style): trend line, ray, horizontal line / ray, vertical line,
 * rectangle and text. Anchored by time (ms) and price, so they stay put across timeframes, and
 * kept per symbol.
 */

export type DrawKind = 'trend' | 'ray' | 'hline' | 'hray' | 'vline' | 'rect' | 'range' | 'candle' | 'text' | 'bookmark';
export interface DPoint { t: number; p: number }
export interface Drawing {
  id: string;
  kind: DrawKind;
  a: DPoint;
  b?: DPoint; // two-point kinds only
  color: string;
  dashed?: boolean;
  text?: string;
}

export const TWO_POINT: readonly DrawKind[] = ['trend', 'ray', 'rect', 'range'];
export const COLORS = ['#4c9ffe', '#f0b429', '#2fb67c', '#e5534b', '#b07cff', '#e6e9ef'] as const;

export const TOOLS: readonly { kind: DrawKind; label: string; key: string }[] = [
  { kind: 'trend', label: 'Trend line', key: 'Alt+T' },
  { kind: 'ray', label: 'Ray (keeps going right)', key: '' },
  { kind: 'hline', label: 'Horizontal line', key: 'Alt+H' },
  { kind: 'hray', label: 'Horizontal ray (from a point to the right)', key: 'Alt+J' },
  { kind: 'vline', label: 'Vertical line', key: 'Alt+V' },
  { kind: 'rect', label: 'Rectangle', key: 'Alt+R' },
  { kind: 'range', label: 'Range: measure points, %, $, bars and time between two clicks', key: 'Alt+M' },
  { kind: 'candle', label: 'Candle: click a candle to measure its range, body and wicks', key: 'Alt+C' },
  { kind: 'text', label: 'Text note', key: '' },
  { kind: 'bookmark', label: 'Price bookmark: drag the magnifier up / down to look at a price (Alt+B)', key: 'Alt+B' },
];

export const newId = (): string => Math.random().toString(36).slice(2, 10);
export const BOOKMARK_COLOR = '#ffcc4d';

/** Dollars per point for the symbols we trade (null = unknown). */
export function pointValue(symbol: string | null): { label: string; usd: number }[] {
  const s = (symbol ?? '').toUpperCase();
  if (s.startsWith('MES')) return [{ label: 'MES', usd: 5 }];
  if (s.startsWith('MNQ')) return [{ label: 'MNQ', usd: 2 }];
  if (s.startsWith('ES')) return [{ label: 'ES', usd: 50 }, { label: 'MES', usd: 5 }];
  if (s.startsWith('NQ')) return [{ label: 'NQ', usd: 20 }, { label: 'MNQ', usd: 2 }];
  return [];
}

/** Touches of a level since `fromT` (one per visit), the last one, and how far price has moved away since. */
export function touchInfo(bars: readonly { t: number; h: number; l: number }[], price: number, fromT: number):
  { count: number; lastT: number | null; awayPts: number | null } {
  let count = 0; let inside = false; let lastT: number | null = null; let lastIdx = -1;
  bars.forEach((b, i) => {
    if (b.t < fromT) return;
    const hit = b.l <= price && b.h >= price;
    if (hit && !inside) count += 1;
    if (hit) { lastT = b.t; lastIdx = i; }
    inside = hit;
  });
  if (lastIdx < 0 || lastIdx >= bars.length - 1) return { count, lastT, awayPts: lastIdx < 0 ? null : 0 };
  const after = bars.slice(lastIdx + 1);
  const above = bars[bars.length - 1].l > price;
  const away = above ? Math.max(...after.map((b) => b.h)) - price : price - Math.min(...after.map((b) => b.l));
  return { count, lastT, awayPts: Math.max(0, away) };
}

/** Fractional bar position of a time: between loaded bars by position, outside them by bar width. */
export function timeToLogical(times: readonly number[], barMs: number, t: number): number {
  const n = times.length;
  if (!n) return 0;
  if (t <= times[0]) return (t - times[0]) / barMs;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / barMs;
  let lo = 0; let hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= t) lo = m; else hi = m; }
  return lo + Math.min(1, (t - times[lo]) / Math.min(barMs, times[hi] - times[lo]));
}

/** The time at a fractional bar position (the inverse of timeToLogical). */
export function logicalToTime(times: readonly number[], barMs: number, l: number): number {
  const n = times.length;
  if (!n) return 0;
  if (l <= 0) return times[0] + l * barMs;
  if (l >= n - 1) return times[n - 1] + (l - (n - 1)) * barMs;
  const i = Math.floor(l);
  return times[i] + (l - i) * Math.min(barMs, times[i + 1] - times[i]);
}

/** How many times price came back to a level after `fromT` (back-to-back bars count once). */
export function touches(bars: readonly { t: number; h: number; l: number }[], price: number, fromT: number): number {
  let n = 0; let inside = false;
  for (const b of bars) {
    if (b.t <= fromT) continue;
    const hit = b.l <= price && b.h >= price;
    if (hit && !inside) n += 1;
    inside = hit;
  }
  return n;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax; const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const k = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

/** A ray from a through b, cut at the chart's right edge (or left edge if it points left). */
export function rayEnd(ax: number, ay: number, bx: number, by: number, width: number): [number, number] {
  if (bx === ax) return [bx, by];
  const edge = bx > ax ? width : 0;
  return [edge, ay + ((by - ay) * (edge - ax)) / (bx - ax)];
}

/** Snap a price to the nearest open / high / low / close of a bar if it's within `maxDist`. */
export function magnet(price: number, bar: { o: number; h: number; l: number; c: number } | null, maxDist: number): number {
  if (!bar) return price;
  let best = price; let bd = maxDist;
  for (const v of [bar.o, bar.h, bar.l, bar.c]) { const d = Math.abs(v - price); if (d <= bd) { bd = d; best = v; } }
  return best;
}

// ---- measuring ---------------------------------------------------------------------------------
const money = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;
const pts = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "45m", "2h 10m", "3d 4h" */
export function spanText(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60); const r = m % 60;
  if (h < 24) return r ? `${h}h ${r}m` : `${h}h`;
  const d = Math.floor(h / 24); const rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
}

/** What a Range drawing says: move from a to b in points, %, dollars, bars and time. */
export function rangeStats(a: DPoint, b: DPoint, times: readonly number[], barMs: number, symbol: string | null):
  { up: boolean; lines: string[] } {
  const move = b.p - a.p; const up = move >= 0;
  const pct = a.p ? (move / a.p) * 100 : 0;
  const bars = Math.round(Math.abs(timeToLogical(times, barMs, b.t) - timeToLogical(times, barMs, a.t)));
  const usd = pointValue(symbol).map((v) => `${money(Math.abs(move) * v.usd)} ${v.label}`).join(' · ');
  return {
    up,
    lines: [
      `${up ? '+' : '−'}${pts(Math.abs(move))} pts  (${up ? '+' : '−'}${Math.abs(pct).toFixed(2)}%)`,
      ...(usd ? [`${usd} per contract`] : []),
      `${bars} bar${bars === 1 ? '' : 's'} · ${spanText(b.t - a.t)}`,
    ],
  };
}

/** What a Candle measurement says: full range, body, wicks, dollars and size vs the last 20 candles. */
export function candleStats(bar: { o: number; h: number; l: number; c: number }, before: readonly { h: number; l: number }[], symbol: string | null):
  { up: boolean; lines: string[] } {
  const range = bar.h - bar.l; const body = Math.abs(bar.c - bar.o);
  const top = bar.h - Math.max(bar.o, bar.c); const bottom = Math.min(bar.o, bar.c) - bar.l;
  const prev = before.slice(-20);
  const avg = prev.length ? prev.reduce((s, b) => s + (b.h - b.l), 0) / prev.length : 0;
  const usd = pointValue(symbol).map((v) => `${money(range * v.usd)} ${v.label}`).join(' · ');
  const vs = avg > 0 ? `${(range / avg).toFixed(1)}× the last ${prev.length} candles (avg ${pts(avg)})` : '';
  return {
    up: bar.c >= bar.o,
    lines: [
      `Range ${pts(range)} pts${usd ? `  ·  ${usd}` : ''}`,
      `Body ${pts(body)} · top wick ${pts(top)} · bottom wick ${pts(bottom)}`,
      ...(vs ? [vs] : []),
    ],
  };
}

/** The Candle tool's four price lines: high and low in grey, open in gold, close in white. */
export function ohlcMarks(bar: { o: number; h: number; l: number; c: number }): { key: 'H' | 'O' | 'C' | 'L'; price: number; color: string; text: string }[] {
  return [
    { key: 'H', price: bar.h, color: '#8b93a1', text: `H ${pts(bar.h)}` },
    { key: 'O', price: bar.o, color: '#f5c518', text: `O ${pts(bar.o)}` },
    { key: 'C', price: bar.c, color: '#d1d4dc', text: `C ${pts(bar.c)}` },
    { key: 'L', price: bar.l, color: '#8b93a1', text: `L ${pts(bar.l)}` },
  ];
}
