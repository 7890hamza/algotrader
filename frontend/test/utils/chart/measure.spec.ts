import { describe, expect, it } from 'vitest';
import { candleStats, rangeStats, spanText } from '@/utils/chart/drawings';

const M = 60_000;
const times = Array.from({ length: 100 }, (_, i) => 1_700_000_000_000 + i * 5 * M);

describe('range measuring', () => {
  it('reads an ES move up in points, %, dollars, bars and time', () => {
    const st = rangeStats({ t: times[10], p: 6000 }, { t: times[22], p: 6012.5 }, times, 5 * M, 'ES');
    expect(st.up).toBe(true);
    expect(st.lines[0]).toBe('+12.50 pts  (+0.21%)');
    expect(st.lines[1]).toBe('$625 ES · $63 MES per contract');
    expect(st.lines[2]).toBe('12 bars · 1h');
  });
  it('reads an NQ move down', () => {
    const st = rangeStats({ t: times[0], p: 21000 }, { t: times[3], p: 20950 }, times, 5 * M, 'NQ');
    expect(st.up).toBe(false);
    expect(st.lines[0]).toBe('−50.00 pts  (−0.24%)');
    expect(st.lines[1]).toBe('$1,000 NQ · $100 MNQ per contract');
  });
  it('formats time spans', () => {
    expect(spanText(45 * M)).toBe('45m');
    expect(spanText(130 * M)).toBe('2h 10m');
    expect(spanText((24 * 3 + 4) * 60 * M)).toBe('3d 4h');
  });
});

describe('candle measuring', () => {
  it('splits a candle into range, body and wicks and compares it to recent candles', () => {
    const before = Array.from({ length: 20 }, () => ({ h: 10, l: 5 }));
    const st = candleStats({ o: 100, h: 110, l: 95, c: 106 }, before, 'MES');
    expect(st.up).toBe(true);
    expect(st.lines[0]).toBe('Range 15.00 pts  ·  $75 MES');
    expect(st.lines[1]).toBe('Body 6.00 · top wick 4.00 · bottom wick 5.00');
    expect(st.lines[2]).toBe('3.0× the last 20 candles (avg 5.00)');
  });
});

describe('candle OHLC lines', () => {
  it('gives high, open, close and low with prices and colors', async () => {
    const { ohlcMarks } = await import('@/utils/chart/drawings');
    const m = ohlcMarks({ o: 7083.25, h: 7091, l: 7080, c: 7081 });
    expect(m.map((x) => x.text)).toEqual(['H 7,091.00', 'O 7,083.25', 'C 7,081.00', 'L 7,080.00']);
    expect(m.find((x) => x.key === 'O')?.color).toBe('#f5c518');
  });
});
