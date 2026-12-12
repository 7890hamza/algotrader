// MtfSdev - AlgoTrader's MTF SDEV for NinjaTrader 8: same math, same look.
//
// For each timeframe candle (1H, 4H, daily, weekly, monthly), a candle's net change % =
// (close - open) / open x 100. 1 SDEV = population standard deviation of the previous `Lookback`
// finished candles of that timeframe (`Lookback monthly` for the month). The running candle gets
//   open, open x (1 +/- k x SDEV / 100) for k = 0.5, 1, 1.5 (and 2 if switched on).
// Candles follow the CME day, New York time (same as the app):
//   1H  clock hours            4H  four-hour blocks from 6 PM
//   D   6 PM - 5 PM  (3 PM - 2 PM Pacific)
//   W   the week of CME days (opens Sunday 6 PM)      M   the calendar month of CME days
// The first candle seen is skipped (it may have started before the data did), as in the app.
//
// Also: previous day / week high and low (grey) with a "Hit" arrow on the first touch (only when
// the day / week opened on the near side of the line), and the day-range bar at the right edge:
// today's high-low as a blue bar, its 50% line ("50% DR"), the % of the average daily range used,
// and a faint track showing how far a normal-sized day could still reach.
//
// Look (from the app): thin dotted lines, open in gold #C8962E, levels in green #4B9A82, labels
// in #E6E6E6 right of the last candle ("D Open", "+0.5", "W +1", "M -1.5"). Only the running
// candles are drawn; weekly / monthly lines and PWH / PWL are short stubs beside price (Stub hours).
//
// Data: the math runs on its own 1-minute series, so it matches on any chart timeframe.
//   - Use the "CME US Index Futures ETH" trading hours (the full 6 PM - 5 PM day).
//   - Days to load: about 35 for daily + 1H/4H, 170 for weekly, 430 for monthly (12 months + warm-up).
//     A timeframe without enough history simply isn't drawn yet.
//
// Install: copy to  Documents\NinjaTrader 8\bin\Custom\Indicators\  then New > NinjaScript Editor,
// press F5. It is a new indicator: it doesn't change LevelsPlus, OiWalls or anything else.
// Read-only: it never places, changes or cancels orders.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Windows.Media;
using System.Xml.Serialization;
using NinjaTrader.Data;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
    public class MtfSdev : Indicator
    {
        // One timeframe: its running candle and the % net changes of finished candles.
        private class Frame
        {
            public string Key;          // "d", "w", "m", "h4", "h1"
            public string Label;        // "D", "W", "M", "4H", "1H"
            public bool Stub;           // weekly / monthly: short stub beside price
            public readonly List<double> History = new List<double>();
            public long CandleKey = long.MinValue;
            public bool First = true;   // the first candle seen may be partial: never used
            public double Open, Close;
            public DateTime Start;      // chart time of the candle's first minute
            public double Sigma = double.NaN;
        }

        // Previous day / week high-low and the first touch of each.
        private class Prior
        {
            public string HighLabel, LowLabel;
            public bool Stub;
            public long Key = long.MinValue;
            public bool Seen;           // one full period has finished
            public double CurHigh = double.MinValue, CurLow = double.MaxValue;
            public double High = double.NaN, Low = double.NaN;
            public DateTime Start;
            public bool WatchHigh, WatchLow;
            public DateTime HighHit = DateTime.MinValue, LowHit = DateTime.MinValue;
        }

        private class LevelLine
        {
            public double Price; public DateTime Start; public string Text;
            public SharpDX.Color4 Color; public bool Dotted; public bool Stub;
            public DateTime Hit; public bool HitFromBelow;
            public float Y, LabelY;
        }

        private static readonly double[] AllLevels = { 0.5, 1.0, 1.5, 2.0 };
        private readonly List<Frame> frames = new List<Frame>();
        private Prior pDay, pWeek;
        private TimeZoneInfo chartTz, nyTz;
        private static readonly DateTime Epoch = new DateTime(1970, 1, 1);

        // day range
        private long rangeKey = long.MinValue;
        private bool rangeFirst = true;
        private double dayHigh = double.NaN, dayLow = double.NaN;
        private readonly List<double> dayRanges = new List<double>();
        private double adr = double.NaN;

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Description = "AlgoTrader MTF SDEV: net change SDEV levels for the running 1H, 4H, daily, weekly and monthly candles (CME day), prior day / week high-low with Hit arrows, and the day-range bar.";
                Name = "MtfSdev";
                Calculate = Calculate.OnPriceChange;
                IsOverlay = true;
                DisplayInDataBox = false;
                DrawOnPricePanel = true;
                PaintPriceMarkers = false;
                IsSuspendedWhileInactive = true;
                BarsRequiredToPlot = 0;

                ShowDaily = true;
                ShowWeekly = true;
                ShowMonthly = true;
                Show4H = false;
                Show1H = false;
                ShowPrior = true;
                ShowRange = true;
                Level05 = true;
                Level10 = true;
                Level15 = true;
                Level20 = false;
                Lookback = 20;
                LookbackMonthly = 12;
                StubHours = 3;

                OpenBrush = MakeBrush(0xC8, 0x96, 0x2E);
                LevelBrush = MakeBrush(0x4B, 0x9A, 0x82);
                LabelBrush = MakeBrush(0xE6, 0xE6, 0xE6);
                PriorBrush = MakeBrush(0x8A, 0x91, 0x9C);
                RangeBrush = MakeBrush(0x37, 0x8A, 0xDD);
            }
            else if (State == State.Configure)
            {
                AddDataSeries(BarsPeriodType.Minute, 1);
            }
            else if (State == State.DataLoaded)
            {
                chartTz = NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo;
                nyTz = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
                frames.Clear();
                // drawing order matches the app: D, W, M, 4H, 1H
                if (ShowDaily) frames.Add(new Frame { Key = "d", Label = "D" });
                if (ShowWeekly) frames.Add(new Frame { Key = "w", Label = "W", Stub = true });
                if (ShowMonthly) frames.Add(new Frame { Key = "m", Label = "M", Stub = true });
                if (Show4H) frames.Add(new Frame { Key = "h4", Label = "4H" });
                if (Show1H) frames.Add(new Frame { Key = "h1", Label = "1H" });
                pDay = new Prior { HighLabel = "PDH", LowLabel = "PDL" };
                pWeek = new Prior { HighLabel = "PWH", LowLabel = "PWL", Stub = true };
            }
        }

        protected override void OnBarUpdate()
        {
            if (BarsInProgress == 0)
            {
                // keep the right-edge labels moving with live price
                if (State == State.Realtime) ForceRefresh();
                return;
            }
            if (BarsInProgress != 1 || CurrentBars[1] < 0) return;

            DateTime barStart = Times[1][0].AddMinutes(-1);          // chart time
            DateTime ny = TimeZoneInfo.ConvertTime(barStart, chartTz, nyTz);
            int nyMin = ny.Hour * 60 + ny.Minute;
            if (nyMin >= 17 * 60 && nyMin < 18 * 60) return;         // the CME daily break
            DateTime cmeDate = nyMin >= 18 * 60 ? ny.Date.AddDays(1) : ny.Date;
            long cmeDays = (long)(cmeDate - Epoch).TotalDays;
            double o = Opens[1][0], h = Highs[1][0], l = Lows[1][0], c = Closes[1][0];

            foreach (Frame f in frames)
            {
                long key = CandleKey(f.Key, ny, nyMin, cmeDate, cmeDays);
                if (key != f.CandleKey)
                {
                    if (f.CandleKey != long.MinValue)
                    {
                        if (!f.First && f.Open > 0) f.History.Add((f.Close - f.Open) / f.Open * 100);
                        f.First = false;
                        if (f.History.Count > 400) f.History.RemoveAt(0);
                    }
                    f.CandleKey = key;
                    f.Open = o;
                    f.Start = barStart;
                    f.Sigma = PopSd(f.History, f.Key == "m" ? LookbackMonthly : Lookback);
                }
                f.Close = c;
            }

            if (ShowPrior)
            {
                StepPrior(pDay, cmeDays, barStart, o, h, l);
                StepPrior(pWeek, (cmeDays + 3) / 7, barStart, o, h, l);
            }
            if (ShowRange) StepRange(cmeDays, h, l);
        }

        private static long CandleKey(string tf, DateTime ny, int nyMin, DateTime cmeDate, long cmeDays)
        {
            switch (tf)
            {
                case "h1": return ny.Ticks / TimeSpan.TicksPerHour;
                case "h4": return cmeDays * 6 + (((nyMin - 18 * 60) % 1440 + 1440) % 1440) / 240;
                case "d": return cmeDays;
                case "w": return (cmeDays + 3) / 7;   // Monday-based; Sunday evening belongs to Monday's week
                default: return cmeDate.Year * 12L + cmeDate.Month;
            }
        }

        private void StepPrior(Prior p, long key, DateTime barStart, double o, double h, double l)
        {
            if (key != p.Key)
            {
                if (p.Key != long.MinValue)
                {
                    if (p.Seen || p.CurHigh > double.MinValue)
                    {
                        p.High = p.CurHigh;
                        p.Low = p.CurLow;
                    }
                    p.Seen = true;
                }
                p.Key = key;
                p.Start = barStart;
                p.CurHigh = double.MinValue;
                p.CurLow = double.MaxValue;
                p.HighHit = p.LowHit = DateTime.MinValue;
                // Hit arrows only when the period opened on the near side of the line
                p.WatchHigh = !double.IsNaN(p.High) && !(o > p.High);
                p.WatchLow = !double.IsNaN(p.Low) && !(o < p.Low);
            }
            p.CurHigh = Math.Max(p.CurHigh, h);
            p.CurLow = Math.Min(p.CurLow, l);
            if (p.WatchHigh && p.HighHit == DateTime.MinValue && h >= p.High) p.HighHit = barStart;
            if (p.WatchLow && p.LowHit == DateTime.MinValue && l <= p.Low) p.LowHit = barStart;
        }

        private void StepRange(long key, double h, double l)
        {
            if (key != rangeKey)
            {
                if (rangeKey != long.MinValue)
                {
                    if (!rangeFirst && !double.IsNaN(dayHigh)) dayRanges.Add(dayHigh - dayLow);
                    rangeFirst = false;
                    if (dayRanges.Count > 400) dayRanges.RemoveAt(0);
                }
                rangeKey = key;
                dayHigh = h;
                dayLow = l;
                adr = Mean(dayRanges, Lookback);
            }
            dayHigh = Math.Max(dayHigh, h);
            dayLow = Math.Min(dayLow, l);
        }

        private static double PopSd(List<double> v, int n)
        {
            if (v.Count < n || n < 2) return double.NaN;
            double mean = 0;
            for (int i = v.Count - n; i < v.Count; i++) mean += v[i];
            mean /= n;
            double ss = 0;
            for (int i = v.Count - n; i < v.Count; i++) ss += (v[i] - mean) * (v[i] - mean);
            return Math.Sqrt(ss / n);
        }

        private static double Mean(List<double> v, int n)
        {
            if (v.Count < n || n < 1) return double.NaN;
            double s = 0;
            for (int i = v.Count - n; i < v.Count; i++) s += v[i];
            return s / n;
        }

        // ---- drawing --------------------------------------------------------------------------------
        private List<LevelLine> BuildLines()
        {
            var lines = new List<LevelLine>();
            var open = ToColor(OpenBrush, 1f);
            var lvl = ToColor(LevelBrush, 1f);
            var grey = ToColor(PriorBrush, 1f);
            foreach (Frame f in frames)
            {
                if (double.IsNaN(f.Sigma) || f.Open <= 0) continue;
                string prefix = f.Key == "d" ? "" : f.Label + " ";
                lines.Add(new LevelLine { Price = f.Open, Start = f.Start, Text = f.Label + " Open", Color = open, Dotted = true, Stub = f.Stub });
                foreach (double k in AllLevels)
                {
                    if (!LevelOn(k)) continue;
                    double d = f.Open * k * f.Sigma / 100;
                    string kt = k.ToString("0.#", System.Globalization.CultureInfo.InvariantCulture);
                    lines.Add(new LevelLine { Price = f.Open + d, Start = f.Start, Text = prefix + "+" + kt, Color = lvl, Dotted = true, Stub = f.Stub });
                    lines.Add(new LevelLine { Price = f.Open - d, Start = f.Start, Text = prefix + "-" + kt, Color = lvl, Dotted = true, Stub = f.Stub });
                }
            }
            if (ShowPrior)
                foreach (Prior p in new[] { pDay, pWeek })
                {
                    if (p == null || double.IsNaN(p.High)) continue;
                    lines.Add(new LevelLine { Price = p.High, Start = p.Start, Text = p.HighLabel, Color = grey, Stub = p.Stub, Hit = p.HighHit, HitFromBelow = true });
                    lines.Add(new LevelLine { Price = p.Low, Start = p.Start, Text = p.LowLabel, Color = grey, Stub = p.Stub, Hit = p.LowHit, HitFromBelow = false });
                }
            return lines;
        }

        private bool LevelOn(double k)
        {
            return (k == 0.5 && Level05) || (k == 1.0 && Level10) || (k == 1.5 && Level15) || (k == 2.0 && Level20);
        }

        protected override void OnRender(NinjaTrader.Gui.Chart.ChartControl chartControl, NinjaTrader.Gui.Chart.ChartScale chartScale)
        {
            base.OnRender(chartControl, chartScale);
            if (ChartBars == null || Bars == null || Bars.Count == 0) return;
            int lastIdx = Bars.Count - 1;
            DateTime lastTime = Bars.GetTime(lastIdx);
            float right = ChartPanel.X + ChartPanel.W;
            float endX = Math.Min(chartControl.GetXByBarIndex(ChartBars, lastIdx), right - 40f);

            var factory = NinjaTrader.Core.Globals.DirectWriteFactory;
            var d2d = NinjaTrader.Core.Globals.D2DFactory;
            var oldAa = RenderTarget.AntialiasMode;
            RenderTarget.AntialiasMode = SharpDX.Direct2D1.AntialiasMode.Aliased;
            using (var label = new SharpDX.DirectWrite.TextFormat(factory, "Segoe UI", SharpDX.DirectWrite.FontWeight.SemiBold, SharpDX.DirectWrite.FontStyle.Normal, 12f))
            using (var mark = new SharpDX.DirectWrite.TextFormat(factory, "Segoe UI", SharpDX.DirectWrite.FontWeight.SemiBold, SharpDX.DirectWrite.FontStyle.Normal, 11f))
            using (var small = new SharpDX.DirectWrite.TextFormat(factory, "Segoe UI", SharpDX.DirectWrite.FontWeight.Medium, SharpDX.DirectWrite.FontStyle.Normal, 11f))
            using (var dots = new SharpDX.Direct2D1.StrokeStyle(d2d, new SharpDX.Direct2D1.StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Custom, DashCap = SharpDX.Direct2D1.CapStyle.Flat }, new float[] { 2f, 3f }))
            using (var labelBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, ToColor(LabelBrush, 1f)))
            {
                List<LevelLine> lines = BuildLines();
                lines.RemoveAll(ln => ln.Price > chartScale.MaxValue || ln.Price < chartScale.MinValue);
                foreach (LevelLine ln in lines) { ln.Y = chartScale.GetYByValue(ln.Price); ln.LabelY = ln.Y; }
                // labels never overlap: spread top to bottom, 13 px apart (lines stay put)
                lines.Sort((a, b) => a.Y.CompareTo(b.Y));
                for (int i = 1; i < lines.Count; i++)
                    if (lines[i].LabelY - lines[i - 1].LabelY < 13f) lines[i].LabelY = lines[i - 1].LabelY + 13f;

                foreach (LevelLine ln in lines)
                {
                    DateTime start = ln.Stub && lastTime.AddHours(-StubHours) > ln.Start ? lastTime.AddHours(-StubHours) : ln.Start;
                    int startIdx = Math.Max(0, ChartBars.GetBarIdxByTime(chartControl, start));
                    float x0 = chartControl.GetXByBarIndex(ChartBars, startIdx);
                    float y = (float)Math.Round(ln.Y) + 0.5f;
                    using (var b = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, ln.Color))
                    {
                        if (endX > x0)
                        {
                            if (ln.Dotted) RenderTarget.DrawLine(new SharpDX.Vector2(x0, y), new SharpDX.Vector2(endX, y), b, 1f, dots);
                            else RenderTarget.DrawLine(new SharpDX.Vector2(x0, y), new SharpDX.Vector2(endX, y), b, 1f);
                        }
                        if (ln.Hit != DateTime.MinValue)
                        {
                            int hi = ChartBars.GetBarIdxByTime(chartControl, ln.Hit);
                            float hx = chartControl.GetXByBarIndex(ChartBars, Math.Max(0, hi));
                            DrawHit(d2d, b, mark, hx, ln.Y, ln.HitFromBelow, ln.Hit);
                        }
                    }
                    using (var layout = new SharpDX.DirectWrite.TextLayout(factory, ln.Text, label, 200f, 16f))
                    {
                        float lx = Math.Min(endX + 8f, right - layout.Metrics.Width - 8f);
                        RenderTarget.DrawTextLayout(new SharpDX.Vector2(lx, ln.LabelY - layout.Metrics.Height / 2f), layout, labelBrush);
                    }
                }

                if (ShowRange && !double.IsNaN(dayHigh)) DrawRangeBar(chartScale, right, small, factory);
            }
            RenderTarget.AntialiasMode = oldAa;
        }

        // Up-touch: arrow above the line pointing down at it; down-touch: below, pointing up. "Hit 8:00 AM".
        private void DrawHit(SharpDX.Direct2D1.Factory d2d, SharpDX.Direct2D1.Brush brush, SharpDX.DirectWrite.TextFormat font, float x, float y, bool fromBelow, DateTime when)
        {
            float dir = fromBelow ? -1f : 1f;
            float tip = y + dir * 3f, bas = y + dir * 13f;
            RenderTarget.AntialiasMode = SharpDX.Direct2D1.AntialiasMode.PerPrimitive;
            using (var geo = new SharpDX.Direct2D1.PathGeometry(d2d))
            {
                using (var sink = geo.Open())
                {
                    sink.BeginFigure(new SharpDX.Vector2(x, tip), SharpDX.Direct2D1.FigureBegin.Filled);
                    sink.AddLine(new SharpDX.Vector2(x - 6f, bas));
                    sink.AddLine(new SharpDX.Vector2(x + 6f, bas));
                    sink.EndFigure(SharpDX.Direct2D1.FigureEnd.Closed);
                    sink.Close();
                }
                RenderTarget.FillGeometry(geo, brush);
            }
            RenderTarget.AntialiasMode = SharpDX.Direct2D1.AntialiasMode.Aliased;
            string text = "Hit " + when.ToString("h:mm tt");
            using (var layout = new SharpDX.DirectWrite.TextLayout(NinjaTrader.Core.Globals.DirectWriteFactory, text, font, 200f, 16f))
            {
                float ty = fromBelow ? bas - layout.Metrics.Height : bas;
                RenderTarget.DrawTextLayout(new SharpDX.Vector2(x + 8f, ty), layout, brush);
            }
        }

        // Today's high-low as a bar at the right edge, 50% line, % of ADR used, faint ADR track.
        private void DrawRangeBar(NinjaTrader.Gui.Chart.ChartScale chartScale, float right, SharpDX.DirectWrite.TextFormat font, SharpDX.DirectWrite.Factory factory)
        {
            const float width = 10f;
            float x = right - width - 10f;
            float yHigh = chartScale.GetYByValue(dayHigh), yLow = chartScale.GetYByValue(dayLow);
            double mid = (dayHigh + dayLow) / 2;
            float yMid = chartScale.GetYByValue(mid);
            float? trackTop = null;
            if (!double.IsNaN(adr))
            {
                float top = chartScale.GetYByValue(dayLow + adr), bottom = chartScale.GetYByValue(dayHigh - adr);
                trackTop = top;
                using (var track = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color4(139 / 255f, 148 / 255f, 158 / 255f, 0.16f)))
                    RenderTarget.FillRectangle(new SharpDX.RectangleF(x, top, width, bottom - top), track);
            }
            var rc = ToColor(RangeBrush, 0.85f);
            using (var bar = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, rc))
                RenderTarget.FillRectangle(new SharpDX.RectangleF(x, yHigh, width, Math.Max(2f, yLow - yHigh)), bar);
            using (var white = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color4(0xE6 / 255f, 0xE6 / 255f, 0xE6 / 255f, 1f)))
            {
                float ym = (float)Math.Round(yMid) + 0.5f;
                RenderTarget.DrawLine(new SharpDX.Vector2(x - 4f, ym), new SharpDX.Vector2(x + width + 4f, ym), white, 1.5f);
            }
            using (var blue = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, ToColor(RangeBrush, 1f)))
            using (var layout = new SharpDX.DirectWrite.TextLayout(factory, "50% DR", font, 200f, 16f))
                RenderTarget.DrawTextLayout(new SharpDX.Vector2(x - 7f - layout.Metrics.Width, yMid - layout.Metrics.Height / 2f), layout, blue);
            if (!double.IsNaN(adr) && adr > 0)
            {
                string used = Math.Round((dayHigh - dayLow) / adr * 100).ToString("0") + "%";
                using (var dim = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color4(0x9a / 255f, 0xa4 / 255f, 0xb2 / 255f, 1f)))
                using (var layout = new SharpDX.DirectWrite.TextLayout(factory, used, font, 200f, 16f))
                {
                    float topY = Math.Min(trackTop ?? yHigh, yHigh);
                    RenderTarget.DrawTextLayout(new SharpDX.Vector2(x + width / 2f - layout.Metrics.Width / 2f, topY - 4f - layout.Metrics.Height), layout, dim);
                }
            }
        }

        private static SharpDX.Color4 ToColor(Brush brush, float alpha)
        {
            var scb = brush as SolidColorBrush;
            Color c = scb != null ? scb.Color : Colors.Gray;
            return new SharpDX.Color4(c.R / 255f, c.G / 255f, c.B / 255f, alpha);
        }

        private static Brush MakeBrush(byte r, byte g, byte b)
        {
            var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
            brush.Freeze();
            return brush;
        }

        #region Properties
        [Display(Name = "Daily (D)", Order = 1, GroupName = "1. Timeframes")]
        public bool ShowDaily { get; set; }

        [Display(Name = "Weekly (W)", Order = 2, GroupName = "1. Timeframes")]
        public bool ShowWeekly { get; set; }

        [Display(Name = "Monthly (M)", Order = 3, GroupName = "1. Timeframes")]
        public bool ShowMonthly { get; set; }

        [Display(Name = "4 hour (4H)", Order = 4, GroupName = "1. Timeframes")]
        public bool Show4H { get; set; }

        [Display(Name = "1 hour (1H)", Order = 5, GroupName = "1. Timeframes")]
        public bool Show1H { get; set; }

        [Display(Name = "Prior day / week high-low", Order = 6, GroupName = "1. Timeframes")]
        public bool ShowPrior { get; set; }

        [Display(Name = "Day-range bar", Order = 7, GroupName = "1. Timeframes")]
        public bool ShowRange { get; set; }

        [Display(Name = "+/- 0.5", Order = 1, GroupName = "2. Levels")]
        public bool Level05 { get; set; }

        [Display(Name = "+/- 1", Order = 2, GroupName = "2. Levels")]
        public bool Level10 { get; set; }

        [Display(Name = "+/- 1.5", Order = 3, GroupName = "2. Levels")]
        public bool Level15 { get; set; }

        [Display(Name = "+/- 2", Order = 4, GroupName = "2. Levels")]
        public bool Level20 { get; set; }

        [Range(2, 200)]
        [Display(Name = "Lookback (candles)", Description = "Finished candles that make 1 SDEV (and the ADR)", Order = 5, GroupName = "2. Levels")]
        public int Lookback { get; set; }

        [Range(2, 60)]
        [Display(Name = "Lookback monthly", Order = 6, GroupName = "2. Levels")]
        public int LookbackMonthly { get; set; }

        [Range(1, 48)]
        [Display(Name = "Stub hours (W / M / PWH / PWL)", Order = 7, GroupName = "2. Levels")]
        public int StubHours { get; set; }

        [XmlIgnore]
        [Display(Name = "Open line", Order = 1, GroupName = "3. Colors")]
        public Brush OpenBrush { get; set; }
        [Browsable(false)]
        public string OpenBrushSerialize { get { return Serialize.BrushToString(OpenBrush); } set { OpenBrush = Serialize.StringToBrush(value); } }

        [XmlIgnore]
        [Display(Name = "Level lines", Order = 2, GroupName = "3. Colors")]
        public Brush LevelBrush { get; set; }
        [Browsable(false)]
        public string LevelBrushSerialize { get { return Serialize.BrushToString(LevelBrush); } set { LevelBrush = Serialize.StringToBrush(value); } }

        [XmlIgnore]
        [Display(Name = "Labels", Order = 3, GroupName = "3. Colors")]
        public Brush LabelBrush { get; set; }
        [Browsable(false)]
        public string LabelBrushSerialize { get { return Serialize.BrushToString(LabelBrush); } set { LabelBrush = Serialize.StringToBrush(value); } }

        [XmlIgnore]
        [Display(Name = "Prior high / low", Order = 4, GroupName = "3. Colors")]
        public Brush PriorBrush { get; set; }
        [Browsable(false)]
        public string PriorBrushSerialize { get { return Serialize.BrushToString(PriorBrush); } set { PriorBrush = Serialize.StringToBrush(value); } }

        [XmlIgnore]
        [Display(Name = "Day-range bar", Order = 5, GroupName = "3. Colors")]
        public Brush RangeBrush { get; set; }
        [Browsable(false)]
        public string RangeBrushSerialize { get { return Serialize.BrushToString(RangeBrush); } set { RangeBrush = Serialize.StringToBrush(value); } }
        #endregion
    }
}
