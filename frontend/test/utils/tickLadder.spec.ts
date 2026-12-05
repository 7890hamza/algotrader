import { describe, expect, it } from 'vitest';
import { tickDollars, tickMoney, TickTape, ticksBetween, tickSize } from '@/utils/tickLadder';

describe('tick ladder', () => {
  it('knows the tick size and value', () => {
    expect(tickSize('ESZ6')).toBe(0.25);
    expect(tickSize('MNQ')).toBe(0.25);
    expect(tickSize('XYZ', 0.01)).toBe(0.01);
    expect(tickSize('XYZ')).toBeNull();
    expect(tickDollars('ES')).toEqual([{ label: 'ES', usd: 12.5 }, { label: 'MES', usd: 1.25 }]);
    expect(tickDollars('NQ')).toEqual([{ label: 'NQ', usd: 5 }, { label: 'MNQ', usd: 0.5 }]);
  });
  it('counts ticks and dollars', () => {
    expect(ticksBetween(6000, 6003, 0.25)).toBe(12);
    expect(ticksBetween(6003, 6000, 0.25)).toBe(-12);
    expect(tickMoney(12, 'ES')).toBe('$150.00 ES · $15.00 MES');
    expect(tickMoney(-8, 'MNQ')).toBe('$4.00 MNQ');
  });
  it('records each live step on the tape', () => {
    const tape = new TickTape(3);
    expect(tape.push(6000, 0.25)).toBe(0);      // first price is the starting point
    expect(tape.push(6000.25, 0.25)).toBe(1);
    expect(tape.push(6000.25, 0.25)).toBe(0);   // no change, no step
    expect(tape.push(5999.75, 0.25)).toBe(-2);  // two ticks in one update
    tape.push(6000, 0.25); tape.push(6000.25, 0.25);
    expect(tape.steps.map((s) => s.ticks)).toEqual([-2, 1, 1]);   // keeps the newest 3
    expect(tape.counts()).toEqual({ up: 2, down: 2 });
    tape.reset();
    expect(tape.steps).toEqual([]);
  });
});
