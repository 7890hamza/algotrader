import { describe, expect, it } from 'vitest';

import { gapNow, hlInterval, lagText, normalGap, PERP_TWIN } from '@/utils/perpGap';

const M = 60_000;
const bars = (n: number, f: (i: number) => number, skip = -1) =>
  Array.from({ length: n }, (_, i) => ({ t: i * M, c: f(i) })).filter((_, i) => i !== skip);

describe('futures vs perp gap', () => {
  it('pairs the right perp with each futures chart', () => {
    expect(PERP_TWIN.ES).toBe('SP500');
    expect(PERP_TWIN.MES).toBe('SP500');
    expect(PERP_TWIN.NQ).toBe('XYZ100');
    expect(PERP_TWIN.MNQ).toBe('XYZ100');
  });

  it('normal gap is the median over the minutes both traded; one odd minute does not move it', () => {
    const fut = bars(30, (i) => 7600 + i);
    const perp = bars(30, (i) => 7600 + i - (i === 7 ? 30 : 24), 3); // a missing minute and a 30-pt outlier
    const ng = normalGap(fut, perp);
    expect(ng).toEqual({ normal: 24, n: 29 });
    expect(normalGap(bars(5, () => 1), bars(5, () => 0))).toBeNull(); // fewer than 10 shared minutes
  });

  it('lag is today\'s gap minus the normal one, in plain words', () => {
    const g = gapNow(7657.5, 7630.5, 24.22);
    expect(g.gap).toBeCloseTo(27);
    expect(g.lag).toBeCloseTo(2.78);
    expect(lagText(g, 'SP500')).toBe('perp 2.78 pts below normal · futures ahead ▲');
    expect(lagText(gapNow(7650, 7628, 24.22), 'SP500')).toBe('perp 2.22 pts above normal · futures ahead ▼');
    expect(lagText(gapNow(7650, 7625.5, 24.22), 'SP500')).toMatch(/^in step/);
    expect(lagText(gapNow(27000, 26902, 100), 'XYZ100')).toMatch(/^in step/); // 2 pts is in step on NQ
  });

  it('maps chart bar sizes to Hyperliquid candles', () => {
    expect(hlInterval(1)).toBe('1m');
    expect(hlInterval(5)).toBe('5m');
    expect(hlInterval(60)).toBe('1h');
    expect(hlInterval(7)).toBeNull();
  });
});
