import { ohlcMarks } from './drawings';

/**
 * The Candle tool's OHLC lines: dashed lines at the candle's high, open, close and low, starting at
 * its right edge and running 6 candles right, each with its price ("H 7,091.00"). Labels never overlap.
 */
export function drawOhlcLines(
  ctx: CanvasRenderingContext2D,
  bar: { o: number; h: number; l: number; c: number },
  startX: number,
  barStep: number,
  y: (price: number) => number | null,
  font: string,
): void {
  const endX = startX + Math.max(60, barStep * 6);
  const marks = ohlcMarks(bar)
    .map((m) => ({ ...m, y: y(m.price) }))
    .filter((m): m is typeof m & { y: number } => m.y !== null)
    .sort((p, q) => p.y - q.y);
  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  for (const m of marks) {
    const yy = Math.round(m.y) + 0.5;
    ctx.strokeStyle = m.color;
    ctx.beginPath(); ctx.moveTo(startX, yy); ctx.lineTo(endX, yy); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.font = font; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let lastY = -Infinity;
  for (const m of marks) {
    const ly = Math.max(m.y, lastY + 13);
    lastY = ly;
    ctx.fillStyle = m.color;
    ctx.fillText(m.text, endX + 6, ly);
  }
  ctx.restore();
}
