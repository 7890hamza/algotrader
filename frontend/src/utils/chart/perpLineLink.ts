import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, Time } from 'lightweight-charts';
import { watch, type WatchStopHandle } from 'vue';

import { fetchCandles } from '@/api/candleClient';
import { usePerpLineStore } from '@/stores/perpLineStore';
import type { ChartCandle } from '@/types/contracts';
import { fetchHyperliquidBars, type Bar } from '@/utils/cmeNap';
import { FUT_COLOR, GAP_COLOR, gapNow, hlInterval, IN_SYNC_PTS, lagText, normalGap, NORMAL_WINDOW_MIN, PERP_COLOR, PERP_TWIN, type GapNow } from '@/utils/perpGap';

import type { ManagedSeriesApi } from './ChartManager';
import { timeToLogical } from './drawings';

const FONT = (w: number, s: number) => `${w} ${s}px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
const fmt = (v: number, d = 2) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/**
 * Two dashed price lines (futures yellow, Hyperliquid perp in its own color), the perp's path as a
 * dotted trail, and a purple I between them that shows how far the perp is from its usual spot.
 * The perp is drawn shifted by the normal gap so the two lines sit together when they are in step;
 * its tag shows the perp's real price.
 */
class PerpPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time> | null = null;
  times: number[] = [];
  barMs = 60_000;
  twin = '';
  symbol = '';
  futPx: number | null = null;
  perpPx: number | null = null;
  normal: number | null = null;
  trail: Bar[] = [];
  note = '';

  attached(p: SeriesAttachedParameter<Time>): void { this.param = p; }
  detached(): void { this.param = null; }
  update(): void { this.param?.requestUpdate(); }

  now(): GapNow | null {
    return this.futPx === null || this.perpPx === null || this.normal === null ? null : gapNow(this.futPx, this.perpPx, this.normal);
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    const g = this.now();
    if (!g) return [];
    const perpColor = PERP_COLOR[this.twin] ?? '#38c6f4';
    return [
      { coordinate: () => this.y(g.perpPx + g.normal) ?? -100, text: () => `${this.twin} ${fmt(g.perpPx, 1)}`, textColor: () => '#111', backColor: () => perpColor },
      { coordinate: () => this.y(g.futPx) ?? -100, text: () => `${this.symbol} ${fmt(g.futPx)}`, textColor: () => '#111', backColor: () => FUT_COLOR },
    ];
  }

  paneViews(): readonly IPrimitivePaneView[] {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    return [{ zOrder: () => 'top', renderer: () => renderer }];
  }

  private x(t: number): number | null {
    return this.param?.chart.timeScale().logicalToCoordinate(timeToLogical(this.times, this.barMs, t) as Logical) ?? null;
  }
  private y(p: number): number | null { return this.param?.series.priceToCoordinate(p) ?? null; }

  private draw(target: CanvasRenderingTarget2D): void {
    if (!this.param) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const W = mediaSize.width;
      const g = this.now();
      if (!g) {
        if (this.note) { ctx.font = FONT(600, 11); ctx.fillStyle = '#9aa3b2'; ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(this.note, W - 8, 30); }
        return;
      }
      const perpColor = PERP_COLOR[this.twin] ?? '#38c6f4';
      // dotted trail: the perp's path, lined up with the futures by the normal gap
      ctx.setLineDash([1.5, 2.5]); ctx.lineWidth = 1.3; ctx.strokeStyle = perpColor; ctx.globalAlpha = 0.85; ctx.beginPath();
      let on = false;
      for (const b of this.trail) {
        const px = this.x(b.t); const py = this.y(b.c + g.normal);
        if (px === null || py === null || px < -20 || px > W + 20) { on = false; continue; }
        if (on) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        on = true;
      }
      ctx.stroke(); ctx.globalAlpha = 1;
      // dashed price lines across the chart
      const yf = this.y(g.futPx); const yp = this.y(g.perpPx + g.normal);
      if (yf === null || yp === null) return;
      ctx.setLineDash([7, 4]); ctx.lineWidth = 1.8;
      ctx.strokeStyle = FUT_COLOR; ctx.beginPath(); ctx.moveTo(0, Math.round(yf) + 0.5); ctx.lineTo(W, Math.round(yf) + 0.5); ctx.stroke();
      ctx.strokeStyle = perpColor; ctx.beginPath(); ctx.moveTo(0, Math.round(yp) + 0.5); ctx.lineTo(W, Math.round(yp) + 0.5); ctx.stroke();
      ctx.setLineDash([]);
      // the purple I just right of the newest bar (or near the edge when scrolled back)
      const lastT = this.times.length ? this.times[this.times.length - 1] : null;
      const xl = lastT === null ? null : this.x(lastT);
      const spacing = this.param?.chart.timeScale().options().barSpacing ?? 6;
      const xi = Math.min(W - 14, xl === null ? W - 34 : Math.max(xl + Math.max(14, spacing * 2), 14));
      const small = Math.abs(g.lag) < (IN_SYNC_PTS[this.twin] ?? 1);
      ctx.strokeStyle = GAP_COLOR; ctx.globalAlpha = small ? 0.55 : 1; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xi, yf); ctx.lineTo(xi, yp);
      ctx.moveTo(xi - 6, yf); ctx.lineTo(xi + 6, yf);
      ctx.moveTo(xi - 6, yp); ctx.lineTo(xi + 6, yp);
      ctx.stroke(); ctx.globalAlpha = 1;
      // its label, below the lower line, with a thin connector
      const lines = [lagText(g, this.twin), `raw gap ${fmt(g.gap)} · normal ${fmt(g.normal)}`];
      ctx.font = FONT(600, 11.5);
      const w = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 16;
      const h = 38;
      const bx = Math.max(4, xi - w - 18); const by = Math.min(mediaSize.height - h - 4, Math.max(yf, yp) + 18);
      ctx.strokeStyle = GAP_COLOR; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(xi, (yf + yp) / 2); ctx.lineTo(bx + w, by + h / 2); ctx.stroke();
      ctx.fillStyle = 'rgba(42, 35, 80, 0.94)'; ctx.fillRect(bx, by, w, h);
      ctx.strokeStyle = GAP_COLOR; ctx.strokeRect(bx + 0.5, by + 0.5, w - 1, h - 1);
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillStyle = '#ffffff'; ctx.fillText(lines[0], bx + 8, by + 5);
      ctx.font = FONT(500, 11); ctx.fillStyle = '#c9c2f0'; ctx.fillText(lines[1], bx + 8, by + 21);
    });
  }
}

/**
 * Keeps the perp lines on the chart: ES / MES show the SP500 perp, NQ / MNQ show XYZ100. Every 5
 * seconds it reloads Hyperliquid's bars (the chart's size for the trail, 1-minute for the normal gap)
 * and the futures' 1-minute closes. Live only; hidden in Replay.
 */
export class PerpLineLink {
  private readonly prim = new PerpPrimitive();
  private attachedTo: ManagedSeriesApi | null = null;
  private stop: WatchStopHandle | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;

  constructor(
    private readonly host: {
      getSeries(): ManagedSeriesApi | null;
      symbol(): string | null;
      exchange(): string | null;
      candles(): readonly ChartCandle[];
      barMinutes(): number;
      replay: boolean;
    },
  ) {
    const store = usePerpLineStore();
    this.stop = watch(() => store.visible, () => { this.syncSeries(); void this.load(); });
    this.timer = setInterval(() => { void this.load(); }, 5000);
    void this.load();
  }

  private twin(): string | null {
    const s = (this.host.symbol() ?? '').toUpperCase();
    return this.host.replay ? null : PERP_TWIN[s] ?? null;
  }

  syncSeries(): void {
    const series = usePerpLineStore().visible && this.twin() ? this.host.getSeries() : null;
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

  /** Symbol changed. */
  refresh(): void { this.prim.normal = null; this.prim.trail = []; this.syncSeries(); void this.load(); }

  /** New candles: the futures line follows the last close at once. */
  redraw(): void {
    if (!usePerpLineStore().visible) return;
    if (this.attachedTo !== this.host.getSeries()) this.syncSeries();
    const c = this.host.candles();
    this.prim.times = c.map((k) => k.timestamp_ms); this.prim.barMs = this.host.barMinutes() * 60_000;
    if (c.length) this.prim.futPx = c[c.length - 1].close;
    this.prim.update();
  }

  private async load(): Promise<void> {
    const store = usePerpLineStore();
    const twin = this.twin();
    if (!store.visible || !twin || this.busy) { if (!twin) store.status = ''; return; }
    this.busy = true;
    try {
      this.syncSeries();
      const sym = (this.host.symbol() ?? '').toUpperCase();
      const now = Date.now();
      const start = now - NORMAL_WINDOW_MIN * 60_000;
      const [hl1, fut1] = await Promise.all([
        fetchHyperliquidBars(twin, '1m', start, now),
        fetchCandles(sym, 'M1', { startMs: start, endMs: now, exchange: this.host.exchange() ?? undefined }),
      ]);
      const ng = normalGap(fut1.map((k) => ({ t: k.timestamp_ms, c: k.close })), hl1);
      this.prim.twin = twin; this.prim.symbol = sym;
      this.prim.perpPx = hl1.length ? hl1[hl1.length - 1].c : null;
      this.prim.normal = ng?.normal ?? null;
      this.prim.note = ng ? '' : `${twin} perp: not enough overlapping minutes yet (needs 10)`;
      // the trail at the chart's bar size, over the loaded candles (up to 1,500 bars)
      const c = this.host.candles();
      const iv = hlInterval(this.host.barMinutes());
      if (iv && c.length) {
        const from = c[Math.max(0, c.length - 1500)].timestamp_ms;
        this.prim.trail = await fetchHyperliquidBars(twin, iv, from, now);
      } else this.prim.trail = [];
      this.redraw();
      const g = this.prim.now();
      store.status = g ? `${sym} ${fmt(g.futPx)} · ${twin} ${fmt(g.perpPx, 1)} · ${lagText(g, twin)}` : this.prim.note;
    } catch (err) {
      this.prim.note = `${twin} perp: Hyperliquid not reachable (${err instanceof Error ? err.message : 'error'})`;
      store.status = this.prim.note;
      this.prim.update();
    } finally {
      this.busy = false;
    }
  }

  destroy(): void {
    this.stop?.();
    if (this.timer) clearInterval(this.timer);
    try { this.attachedTo?.detachPrimitive(this.prim); } catch { /* gone */ }
    this.attachedTo = null;
  }
}
