import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from 'lightweight-charts';
import { watch, type WatchStopHandle } from 'vue';

import { useTickLadderStore } from '@/stores/tickLadderStore';
import type { ChartCandle } from '@/types/contracts';
import { TICK_COLOR, tickMoney, TickTape, ticksBetween, tickSize } from '@/utils/tickLadder';

import type { ManagedSeriesApi } from './ChartManager';

const FONT = (w: number, s: number) => `${w} ${s}px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
const fmt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const LADDER_W = 64;   // rung width at the right edge of the chart
const REACH = 150;     // px above and below the price that the ladder covers
const SQ = 7;          // trail square size
const STEP_X = 9;      // trail spacing

class TickLadderPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  symbol: string | null = null;
  tick = 0.25;
  price: number | null = null;
  bar: { o: number; h: number; l: number } | null = null;
  tape = new TickTape(40);

  attached(p: SeriesAttachedParameter<Time>): void { this.param = p; }
  detached(): void { this.param = null; }
  update(): void { this.param?.requestUpdate(); }

  paneViews(): readonly IPrimitivePaneView[] {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    return [{ zOrder: () => 'top', renderer: () => renderer }];
  }

  private y(p: number): number | null { return this.param?.series.priceToCoordinate(p) ?? null; }

  private draw(target: CanvasRenderingTarget2D): void {
    if (!this.param || this.price === null) return;
    const P = this.price; const tick = this.tick;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const W = mediaSize.width; const H = mediaSize.height;
      const yP = this.y(P); const yUp = this.y(P + tick);
      if (yP === null || yUp === null) return;
      const px = Math.abs(yP - yUp);                 // pixels per tick at this zoom
      // which rungs to draw: every tick when there is room, else whole points, else every 5 points
      const every = px >= 4 ? 1 : px * 4 >= 4 ? 4 : 20;
      const n = Math.min(400, Math.ceil(REACH / Math.max(px, 0.01)));
      const x1 = W - 6; const x0 = x1 - LADDER_W;
      const base = Math.round(P / tick);
      const open = this.bar?.o ?? null;
      ctx.font = FONT(500, 10.5); ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
      const labels: { y: number; away: number; left: number }[] = [];
      for (let k = -n; k <= n; k++) {
        const idx = base + k;
        const isPoint = idx % 4 === 0; const isFive = idx % 20 === 0;
        if (every === 4 && !isPoint) continue;
        if (every === 20 && !isFive) continue;
        const price = idx * tick; const y = this.y(price);
        if (y === null || y < 0 || y > H) continue;
        const strong = every === 1 ? isPoint : true;
        ctx.strokeStyle = strong ? TICK_COLOR.point : TICK_COLOR.rung; ctx.lineWidth = 1;
        ctx.setLineDash(strong ? [] : [2, 3]);
        const left = strong ? x0 : x0 + LADDER_W * 0.45;
        ctx.beginPath(); ctx.moveTo(left, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke();
        if (strong && k !== 0) labels.push({ y, away: ticksBetween(P, price, tick), left });
      }
      ctx.setLineDash([]);
      // distance labels on the two strong rungs nearest above and below: "+3t" = 3 ticks away
      const above = labels.filter((l) => l.away > 0).sort((p, q) => p.away - q.away).slice(0, 2);
      const below = labels.filter((l) => l.away < 0).sort((p, q) => q.away - p.away).slice(0, 2);
      ctx.fillStyle = '#9aa3b2';
      for (const l of [...above, ...below]) ctx.fillText(`${l.away > 0 ? '+' : '−'}${Math.abs(l.away)}t`, l.left - 4, l.y);
      // the candle's open: a purple rung so you can count ticks from it
      if (open !== null) {
        const yo = this.y(open);
        if (yo !== null && yo >= 0 && yo <= H) {
          ctx.strokeStyle = TICK_COLOR.open; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(x0 - 6, yo); ctx.lineTo(x1, yo); ctx.stroke();
          ctx.fillStyle = TICK_COLOR.open; ctx.textAlign = 'right'; ctx.fillText('open', x1, yo + (yo > yP ? 9 : -9));
        }
      }
      // current price rung
      ctx.strokeStyle = '#f5c518'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x0, yP); ctx.lineTo(x1, yP); ctx.stroke();
      // the tick trail: one square per price change, newest next to the ladder, stepping by ticks
      const steps = this.tape.steps;
      if (steps.length) {
        let yy = yP; let lo = yP; let hi = yP;
        for (let i = steps.length - 1; i >= 0; i--) { yy += steps[i].ticks * px; lo = Math.min(lo, yy); hi = Math.max(hi, yy); }
        const left = Math.max(0, x0 - 34 - steps.length * STEP_X - 6);
        ctx.fillStyle = 'rgba(19, 23, 34, 0.78)';
        ctx.beginPath(); ctx.roundRect(left, lo - 14, x0 - 26 - left, hi - lo + 28, 4); ctx.fill();
      }
      let y = yP; let x = x0 - 34;
      ctx.lineWidth = 1;
      for (let i = steps.length - 1; i >= 0 && x > 0; i--) {
        const s = steps[i];
        const col = s.ticks > 0 ? TICK_COLOR.up : TICK_COLOR.down;
        const yPrev = y + s.ticks * px;         // where price was before this step
        ctx.strokeStyle = `${col}88`;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - STEP_X, yPrev); ctx.stroke();
        ctx.fillStyle = col; ctx.fillRect(x - SQ / 2, y - SQ / 2, SQ, SQ);
        if (Math.abs(s.ticks) > 1) { ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.font = FONT(600, 9.5); ctx.fillText(String(Math.abs(s.ticks)), x, y + (s.ticks > 0 ? -10 : 10)); ctx.font = FONT(500, 10.5); }
        y = yPrev; x -= STEP_X;
      }
      // the counter card
      if (open === null) return;
      const fromOpen = ticksBetween(open, P, tick);
      const up = fromOpen >= 0; const col = up ? TICK_COLOR.up : TICK_COLOR.down;
      const c = this.tape.counts();
      const range = this.bar ? ticksBetween(this.bar.l, this.bar.h, tick) : 0;
      const money = tickMoney(fromOpen, this.symbol);
      const lines = [
        `${up ? '+' : '−'}${Math.abs(fromOpen)} ticks since candle open`,
        `= ${fmt(Math.abs(fromOpen) * tick)} pts${money ? ` · ${money}` : ''}`,
        `This candle: ${range} ticks high to low`,
        steps.length ? `Trail: ${c.up} ticks up · ${c.down} down` : 'Trail: waiting for live ticks',
      ];
      ctx.font = FONT(500, 11);
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 18; const h = lines.length * 16 + 10;
      const bx = Math.max(4, W - w - 8); const by = 52;
      ctx.fillStyle = 'rgba(19, 23, 34, 0.92)'; ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(bx, by, w, h, 5); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      lines.forEach((l, i) => {
        ctx.font = i === 0 ? FONT(700, 12.5) : FONT(500, 11);
        ctx.fillStyle = i === 0 ? col : '#c3c8d2';
        ctx.fillText(l, bx + 9, by + 6 + i * 16);
      });
    });
  }
}

/**
 * Tick ladder: thin rungs every tick (0.25 pt) next to the price, solid every whole point, a purple
 * rung at the candle's open, a trail of green / red squares for each live price step, and a card
 * that counts ticks since the candle opened in points and dollars. Live only; hidden in Replay.
 */
export class TickLadderLink {
  private readonly prim = new TickLadderPrimitive();
  private attachedTo: ManagedSeriesApi | null = null;
  private stop: WatchStopHandle | null = null;

  constructor(
    private readonly host: {
      getSeries(): ManagedSeriesApi | null;
      symbol(): string | null;
      minMove(): number | null;
      candles(): readonly ChartCandle[];
      replay: boolean;
    },
  ) {
    const store = useTickLadderStore();
    this.stop = watch(() => store.visible, () => { this.syncSeries(); this.redraw(); });
  }

  private on(): boolean { return useTickLadderStore().visible && !this.host.replay; }

  syncSeries(): void {
    const series = this.on() ? this.host.getSeries() : null;
    if (series === this.attachedTo) return;
    try { this.attachedTo?.detachPrimitive(this.prim); } catch { /* gone */ }
    this.attachedTo = series;
    series?.attachPrimitive?.(this.prim);
    this.prim.update();
  }

  reattach(): void {
    const series = this.attachedTo;
    if (!series) return;
    try { series.detachPrimitive(this.prim); } catch { /* not attached */ }
    series.attachPrimitive?.(this.prim);
  }

  /** Symbol changed: start a fresh trail. */
  refresh(): void { this.prim.tape.reset(); this.syncSeries(); this.redraw(); }

  /** Candles reloaded or a live update arrived. */
  redraw(): void {
    if (!this.on()) { useTickLadderStore().status = ''; return; }
    if (this.attachedTo !== this.host.getSeries()) this.syncSeries();
    const sym = this.host.symbol();
    const tick = tickSize(sym, this.host.minMove());
    const c = this.host.candles();
    const last = c[c.length - 1];
    if (!tick || !last) return;
    this.prim.symbol = sym; this.prim.tick = tick;
    this.prim.price = last.close;
    this.prim.bar = { o: last.open, h: last.high, l: last.low };
    this.prim.tape.push(last.close, tick);
    this.prim.update();
    const n = ticksBetween(last.open, last.close, tick);
    const money = tickMoney(n, sym);
    useTickLadderStore().status = `${n >= 0 ? '+' : '−'}${Math.abs(n)} ticks since candle open${money ? ` · ${money}` : ''}`;
  }

  destroy(): void {
    this.stop?.();
    try { this.attachedTo?.detachPrimitive(this.prim); } catch { /* gone */ }
    this.attachedTo = null;
  }
}
