<template>
  <div id="chart-wrapper">
    <div
      ref="chartContainer"
      id="lightweight-chart"
      class="chart-container"
      :class="{
        'chart-container--measure-mode': interactionMode === 'measure',
        'chart-container--measure-mode chart-container--position-mode': interactionMode === 'long' || interactionMode === 'short' || interactionMode === 'retrace',
      }"
    />

    <Teleport
      v-if="backtestOverlayStore.selectedRun && backtestOverlayTarget"
      :to="backtestOverlayTarget"
    >
      <div class="backtest-overlay-container">
        <div
          class="backtest-overlay-panel"
        >
          <div class="backtest-overlay-details">
            <span class="backtest-overlay-title">{{ activeBacktestRunTitle }}</span>
            <span class="backtest-overlay-context">{{ activeBacktestRunContext }}</span>
          </div>
          <n-button
            text
            class="backtest-overlay-remove"
            data-testid="remove-backtest-overlay"
            aria-label="Remove Backtest Run overlay"
            @click="removeBacktestOverlay"
          >
            <n-icon size="20">
              <CloseCircleOutline />
            </n-icon>
          </n-button>
        </div>
        <div class="backtest-marker-legend">↑ ↓ Entry · ● Exit · Green Buy · Red Sell</div>
        <div v-if="hoveredBacktestMarker" class="backtest-marker-details" role="tooltip">
          {{ hoveredBacktestMarker }}
        </div>
      </div>
    </Teleport>

    <span class="legend">
      <span class="legend-value">O: <span ref="legendOpen">-</span></span>
      <span class="legend-value">H: <span ref="legendHigh">-</span></span>
      <span class="legend-value">L: <span ref="legendLow">-</span></span>
      <span class="legend-value">C: <span ref="legendClose">-</span></span>
    </span>

    <position-tool-card
      v-if="ptState && ptModel && ptSpec"
      :state="ptState"
      :model="ptModel"
      :spec="ptSpec"
      :symbol="currentMarketStore.symbol"
      :last-price="lastClose"
      @flip="positionTool?.flip()"
      @remove="positionTool?.remove()"
      @qty="(qty: number) => positionTool?.update({ qty })"
      @point-value="(value: number | null) => positionTool?.setCustomPointValue(value)"
    />

    <retrace-tool-card
      v-if="rtSelected"
      :drawing="rtSelected"
      @remove="retraceTool?.removeSelected()"
      @update="(patch: { from?: number; to?: number; lines?: string; aPrice?: number; bPrice?: number }) => retraceTool?.updateSelected(patch)"
    />

    <drawing-toolbar
      :state="drState"
      @tool="(k: DrawKind | null) => drawTool?.setTool(k)"
      @style="(patch: { color?: string; dashed?: boolean }) => drawTool?.style(patch)"
      @remove="drawTool?.removeSelected()"
      @remove-all="drawTool?.removeAll()"
      @hide="drawTool?.toggleHidden()"
      @magnet="drawTool?.toggleMagnet()"
    />

    <mt5-panel v-if="!isSecondPane" />

    <aln-guide-overlay :time-zone="chartTimeZone" />
    <tbr-stats-overlay />
    <seiz-dashboard />
    <setups-panel />
    <replay-bar />
    <am-tbr-guide-overlay :time-zone="chartTimeZone" />

    <div>
      <indicator
        v-for="indicator in getAllIndicators()"
        :key="indicator._id"
        :indicator="indicator"
        :indicator-manager="indicatorManager"
      />
    </div>
  </div>
</template>

<script lang="ts">
import { markRaw, defineComponent, type PropType } from "vue";
import type {
  CandlestickSeriesPartialOptions,
  MouseEventParams,
  Point,
  Time,
} from "lightweight-charts";
import { NButton, NIcon } from "naive-ui";

import { useCandlesticksStore } from "@/stores/candlesticksStore";
import { useGamePlanStore } from "@/stores/gamePlanStore";
import { useIndicatorsStore } from "@/stores/indicatorsStore";
import { useCurrentMarketStore } from "@/stores/currentMarketStore";
import { useCurrentTimeframeStore } from "@/stores/currentTimeframeStore";
import { useBacktestOverlayStore } from "@/stores/backtestOverlayStore";
import { fetchCandles as fetchHistoricalCandles } from "@/api/candleClient";
import { TIMEFRAME_TO_MINUTES } from "@/utils/timeframes";
import type {
  CandleUpdateMessage,
  ChartCandle,
  IndicatorUpdateMessage,
  TimeframeCode,
} from "@/types/contracts";
import { wsService, type WebSocketEventHandler } from "@/utils/websocketService";
import {
  createChartSession,
  type ChartSession,
  type ChartSessionKey,
  type ChartSessionSubscriptionsAdapter,
  type ChartSessionKeyInput,
} from "@/components/Chart/chartSession";
import {
  DEFAULT_CHART_INTERACTION_MODE,
  type ChartInteractionMode,
} from "@/components/Chart/chartInteractionMode";

import {
  createChartInfrastructure,
  type ChartInfrastructure,
  type ChartLogicalRange,
  type ChartOhlcPoint,
  type ManagedSeriesApi,
} from "@/utils/chart";
import { buildMeasurementOverlayModel } from "@/utils/chart/measurementOverlay";
import {
  buildBacktestProtectiveLineSegments,
  buildBacktestTradeMarkers,
  formatBacktestMarkerDetails,
  type LoadedCandleRange,
} from "@/utils/chart/backtestOverlay";
import { getOrCreatePaneOverlayWrapper } from "@/utils/chart/paneOverlay";
import { timeframeToMinutes } from "@/utils/timeframes";
import { displayTimeZoneForTimeframe } from "@/utils/chart/chartTimeZone";
import Indicator from "@/components/Chart/Indicator/Indicator.vue";
import AlnGuideOverlay from "@/components/Chart/AlnGuideOverlay.vue";
import TbrStatsOverlay from "@/components/Chart/TbrStatsOverlay.vue";
import SeizDashboard from "@/components/Chart/SeizDashboard.vue";
import SetupsPanel from "@/components/Chart/SetupsPanel.vue";
import ReplayBar from "@/components/Chart/ReplayBar.vue";
import { useReplayStore } from "@/stores/replayStore";
import { CmeNapLink } from "@/utils/chart/cmeNapLink";
import { DailyCandleLink } from "@/utils/chart/dailyCandleLink";
import { GexLink } from "@/utils/chart/gexLink";
import { PerpLineLink } from "@/utils/chart/perpLineLink";
import { TickLadderLink } from "@/utils/chart/tickLadderLink";
import DrawingToolbar from "@/components/Chart/DrawingToolbar.vue";
import { DrawingController } from "@/utils/chart/drawingController";
import type { DrawKind, Drawing } from "@/utils/chart/drawings";
import { barAtOrBefore, IS_REPLAY, REPLAY_FETCH_LIMIT, replayEndMs } from "@/utils/replay";
import { ReplayCurtainPrimitive } from "@/utils/chart/replayCurtainPrimitive";
import AmTbrGuideOverlay from "@/components/Chart/AmTbrGuideOverlay.vue";
import { CloseCircleOutline } from "@/icons";
import PositionToolCard from "@/components/Chart/PositionToolCard.vue";
import RetraceToolCard from "@/components/Chart/RetraceToolCard.vue";
import Mt5Panel from "@/components/Chart/Mt5Panel.vue";
import { IS_SECOND_PANE } from "@/utils/chartPane";
import { PositionToolController } from "@/utils/chart/positionToolController";
import type { RetraceDrawing } from "@/utils/chart/retraceTool";
import { RetraceToolController } from "@/utils/chart/retraceToolController";
import { GamePlanChartLink } from "@/utils/chart/gamePlanChartLink";
import type { PositionModel, PositionToolState } from "@/utils/chart/positionTool";
import type { ContractSpec } from "@/utils/chart/contractSpecs";
import { fetchBrokerSymbolSpec } from "@/api/brokerClient";

const WHEEL_SETTLE_MS = 250;

type CandlesticksStore = ReturnType<typeof useCandlesticksStore>;
type IndicatorsStore = ReturnType<typeof useIndicatorsStore>;
type CurrentMarketStore = ReturnType<typeof useCurrentMarketStore>;
type CurrentTimeframeStore = ReturnType<typeof useCurrentTimeframeStore>;
type BacktestOverlayStore = ReturnType<typeof useBacktestOverlayStore>;

interface OhlcLegendPoint {
  open?: number;
  high?: number;
  low?: number;
  close?: number;
}

interface RenderCandlestickOptions {
  scrollToRealtime?: boolean;
}

interface MeasurementEndpoint {
  price: number;
  logical: number;
}

interface MeasurementDragState {
  anchorPrice: number;
  anchorLogical: number;
  minMove: number;
}

interface ChartAreaData {
  candlesticksStore: CandlesticksStore;
  indicatorsStore: IndicatorsStore;
  currentMarketStore: CurrentMarketStore;
  currentTimeframeStore: CurrentTimeframeStore;
  backtestOverlayStore: BacktestOverlayStore;
  chartInfrastructure: ChartInfrastructure;
  seriesOptions: CandlestickSeriesPartialOptions;
  crosshairRafId: number | null;
  latestCrosshairParam: MouseEventParams<Time> | null;
  visibleRangeRafId: number | null;
  latestVisibleRange: ChartLogicalRange | null;
  indicatorFlushRafId: number | null;
  pendingIndicatorMessages: Map<string, IndicatorUpdateMessage>;
  ohlcSeriesRef: ManagedSeriesApi | null;
  replayCurtain: ReplayCurtainPrimitive | null;
  lastWheelTs: number;
  wheelSettleTimer: ReturnType<typeof setTimeout> | null;
  candlesFetchLimit: number;
  indicatorBatchSize: number;
  shouldScrollToRealTime: boolean;
  liveGapFetchedFrom: number | null;
  indicatorMessageHandler: WebSocketEventHandler<"indicatorUpdate"> | null;
  chartSession: ChartSession | null;
  backtestOverlayTarget: HTMLElement | null;
  backtestMarkerDetails: Map<string, string>;
  hoveredBacktestMarker: string | null;
  measurementPaneElement: HTMLElement | null;
  activeMeasurement: MeasurementDragState | null;
  positionTool: PositionToolController | null;
  ptState: PositionToolState | null;
  ptModel: PositionModel | null;
  ptSpec: ContractSpec | null;
  retraceTool: RetraceToolController | null;
  gamePlanLink: GamePlanChartLink | null;
  cmeNapLink: CmeNapLink | null;
  dailyCandleLink: DailyCandleLink | null;
  gexLink: GexLink | null;
  perpLineLink: PerpLineLink | null;
  tickLadderLink: TickLadderLink | null;
  rtSelected: RetraceDrawing | null;
  drawTool: DrawingController | null;
  drState: { tool: DrawKind | null; selected: Drawing | null; count: number; hidden: boolean; magnet: boolean };
}

function isOhlcLegendPoint(value: unknown): value is OhlcLegendPoint {
  return (
    typeof value === "object" &&
    value !== null &&
    ("open" in value || "high" in value || "low" in value || "close" in value)
  );
}

export default defineComponent({
  name: "ChartArea",

  components: {
    AlnGuideOverlay,
    TbrStatsOverlay,
    SeizDashboard,
    SetupsPanel,
    ReplayBar,
    AmTbrGuideOverlay,
    CloseCircleOutline,
    PositionToolCard,
    RetraceToolCard,
    DrawingToolbar,
    Mt5Panel,
    Indicator,
    NButton,
    NIcon,
  },

  props: {
    interactionMode: {
      type: String as PropType<ChartInteractionMode>,
      default: DEFAULT_CHART_INTERACTION_MODE,
    },
  },

  emits: ["placed"],

  data(): ChartAreaData {
    return {
      candlesticksStore: useCandlesticksStore(),
      indicatorsStore: useIndicatorsStore(),
      currentMarketStore: useCurrentMarketStore(),
      currentTimeframeStore: useCurrentTimeframeStore(),
      backtestOverlayStore: useBacktestOverlayStore(),
      chartInfrastructure: markRaw(createChartInfrastructure()),
      seriesOptions: {
        priceFormat: {
          type: "price",
        },
      },
      crosshairRafId: null,
      latestCrosshairParam: null,
      visibleRangeRafId: null,
      latestVisibleRange: null,
      indicatorFlushRafId: null,
      pendingIndicatorMessages: new Map(),
      ohlcSeriesRef: null,
      replayCurtain: null,
      lastWheelTs: 0,
      wheelSettleTimer: null,
      candlesFetchLimit: IS_REPLAY ? REPLAY_FETCH_LIMIT : 500,
      indicatorBatchSize: IS_REPLAY ? REPLAY_FETCH_LIMIT : 500,
      shouldScrollToRealTime: false,
      liveGapFetchedFrom: null,
      indicatorMessageHandler: null,
      chartSession: null,
      backtestOverlayTarget: null,
      backtestMarkerDetails: markRaw(new Map()),
      hoveredBacktestMarker: null,
      measurementPaneElement: null,
      activeMeasurement: null,
      positionTool: null,
      ptState: null,
      ptModel: null,
      ptSpec: null,
      retraceTool: null,
      gamePlanLink: null,
      cmeNapLink: null,
      dailyCandleLink: null,
      gexLink: null,
      perpLineLink: null,
      tickLadderLink: null,
      rtSelected: null,
      drawTool: null,
      drState: { tool: null, selected: null, count: 0, hidden: false, magnet: true },
    };
  },

  computed: {
    isSecondPane(): boolean {
      return IS_SECOND_PANE;
    },

    lastClose(): number | null {
      const bars = this.candlesticksStore.data;
      return bars.length ? bars[bars.length - 1].close : null;
    },

    chartTimeZone(): string {
      return displayTimeZoneForTimeframe(this.currentTimeframeStore.value);
    },

    indicatorManager() {
      return this.chartInfrastructure.indicatorManager;
    },

    currentMarketMinMove(): number | null {
      return this.currentMarketStore.min_move;
    },

    currentMarketKey(): string {
      const symbol = this.currentMarketStore.symbol || "";
      const exchange = this.currentMarketStore.exchange || "";
      return `${symbol}|${exchange}`;
    },

    activeBacktestRunTitle(): string {
      const run = this.backtestOverlayStore.selectedRun;
      if (!run) {
        return "";
      }

      return run.request.strategy.strategy_id;
    },

    activeBacktestRunContext(): string {
      const run = this.backtestOverlayStore.selectedRun;
      if (!run) {
        return "";
      }

      const symbol = run.request.symbols[0] ?? "unknown";
      const market = run.request.exchange ? `${run.request.exchange}:${symbol}` : symbol;

      return `${run.request.timeframe} ${market}`;
    },
  },

  watch: {
    currentMarketMinMove(newMinMove: number | null) {
      if (newMinMove && newMinMove > 0) {
        this.setMinMove(newMinMove);
      }
      this.positionTool?.setMarket(this.currentMarketStore.symbol, newMinMove);
    },

    currentMarketKey: {
      handler(newKey: string, oldKey: string | undefined) {
        this.shouldScrollToRealTime = true;
        this.syncPositionToolMarket();

        if (newKey !== oldKey) {
          this.syncChartSession();
        }
      },
      immediate: true,
    },

    "currentTimeframeStore.value": {
      handler(newTimeframe: string, oldTimeframe: string | undefined) {
        this.shouldScrollToRealTime = true;

        if (newTimeframe !== oldTimeframe) {
          this.applyDisplayTimeZone();
          this.syncChartSession();
        }
      },
      immediate: true,
    },

    "backtestOverlayStore.selectedRunId"() {
      this.refreshBacktestMarkers();
    },

    "backtestOverlayStore.closedTrades"() {
      this.refreshBacktestMarkers();
    },

    interactionMode() {
      this.applyInteractionMode();
    },
  },

  created(): void {
    this.positionTool = markRaw(new PositionToolController({
      getSeries: () => this.ohlcSeriesRef,
      coordinateToPrice: (y) => this.chartInfrastructure.coordinateToCandlestickPrice(y),
      coordinateToTime: (x) => {
        const logical = this.chartInfrastructure.coordinateToLogical(x);
        const bars = this.candlesticksStore.data;
        if (logical === null || !bars.length) return null;
        const i = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
        return Math.floor(bars[i].timestamp_ms / 1000);
      },
      recentBars: () => this.candlesticksStore.data.slice(-20),
      setDragScroll: (enabled) => {
        this.chartInfrastructure.setMouseDragScrollEnabled(enabled && this.interactionMode !== 'measure');
      },
      onChange: (state, model, spec) => {
        this.ptState = state;
        this.ptModel = model;
        this.ptSpec = spec;
      },
      onPlaced: () => this.$emit("placed"),
    }));
    this.positionTool.setMarket(this.currentMarketStore.symbol, this.currentMarketMinMove);
    this.retraceTool = markRaw(new RetraceToolController({
      getSeries: () => this.ohlcSeriesRef,
      coordinateToPrice: (y) => this.chartInfrastructure.coordinateToCandlestickPrice(y),
      coordinateToTime: (x) => {
        const logical = this.chartInfrastructure.coordinateToLogical(x);
        const bars = this.candlesticksStore.data;
        if (logical === null || !bars.length) return null;
        const i = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
        return Math.floor(bars[i].timestamp_ms / 1000);
      },
      barAt: (time) => {
        const bar = this.candlesticksStore.data.find((b) => Math.floor(b.timestamp_ms / 1000) === time);
        return bar ? { high: Number(bar.high), low: Number(bar.low) } : null;
      },
      setDragScroll: (enabled) => {
        this.chartInfrastructure.setMouseDragScrollEnabled(enabled && this.interactionMode !== 'measure');
      },
      onChange: (_drawings, selected) => {
        this.rtSelected = selected ? { ...selected, a: { ...selected.a }, b: { ...selected.b }, lines: [...selected.lines] } : null;
      },
      onPlaced: () => this.$emit("placed"),
    }));
    this.retraceTool.setSymbol(this.currentMarketStore.symbol);
    this.drawTool = markRaw(new DrawingController({
      getSeries: () => this.ohlcSeriesRef,
      coordinateToPrice: (y) => this.chartInfrastructure.coordinateToCandlestickPrice(y),
      coordinateToLogical: (x) => this.chartInfrastructure.coordinateToLogical(x),
      bars: () => {
        const data = IS_REPLAY ? this.candlesticksStore.data.filter((c) => c.timestamp_ms <= useReplayStore().cursorMs) : this.candlesticksStore.data;
        return data.map((c) => ({ t: c.timestamp_ms, o: Number(c.open), h: Number(c.high), l: Number(c.low), c: Number(c.close) }));
      },
      barMs: () => (TIMEFRAME_TO_MINUTES[this.currentChartSessionKey().timeframe as TimeframeCode] ?? 1) * 60_000,
      setDragScroll: (enabled) => {
        this.chartInfrastructure.setMouseDragScrollEnabled(enabled && this.interactionMode !== 'measure');
      },
      busy: () => this.interactionMode !== 'pan',
      levelsNear: (price) => {
        const nowSec = Date.now() / 1000;
        const names = new Set<string>();
        for (const l of this.chartInfrastructure.chartManager?.sessionLevelsExcept?.('') ?? []) {
          if (Math.abs(l.price - price) <= 1.5 && l.endTime >= nowSec - 86_400) names.add(l.label);
        }
        for (const l of useGamePlanStore().plan?.levels ?? []) {
          if (Math.abs(l.price - price) <= 1.5) names.add(l.label);
        }
        return [...names].slice(0, 4);
      },
      onChange: (state) => {
        this.drState = { ...state, selected: state.selected ? { ...state.selected } : null };
      },
    }));
    this.drawTool.setSymbol(this.currentMarketStore.symbol);
    if (!IS_SECOND_PANE) {
      this.cmeNapLink = markRaw(new CmeNapLink({
        manager: () => this.chartInfrastructure.chartManager,
        candles: () => this.candlesticksStore.data,
        symbol: () => this.currentMarketStore.symbol,
        barMinutes: () => TIMEFRAME_TO_MINUTES[this.currentChartSessionKey().timeframe as TimeframeCode] ?? 1,
        cursorMs: () => (IS_REPLAY ? useReplayStore().cursorMs : Number.POSITIVE_INFINITY),
        onChange: () => { if (IS_REPLAY) this.replayExtras(); },
      }));
      this.perpLineLink = markRaw(new PerpLineLink({
        getSeries: () => this.ohlcSeriesRef,
        symbol: () => this.currentMarketStore.symbol,
        exchange: () => this.currentMarketStore.exchange,
        candles: () => this.candlesticksStore.data,
        barMinutes: () => TIMEFRAME_TO_MINUTES[this.currentChartSessionKey().timeframe as TimeframeCode] ?? 1,
        replay: IS_REPLAY,
      }));
      this.tickLadderLink = markRaw(new TickLadderLink({
        getSeries: () => this.ohlcSeriesRef,
        symbol: () => this.currentMarketStore.symbol,
        minMove: () => this.currentMarketMinMove,
        candles: () => this.candlesticksStore.data,
        replay: IS_REPLAY,
      }));
      this.gexLink = markRaw(new GexLink({
        getSeries: () => this.ohlcSeriesRef,
        symbol: () => this.currentMarketStore.symbol,
        times: () => this.candlesticksStore.data.map((c) => c.timestamp_ms),
        barMs: () => (TIMEFRAME_TO_MINUTES[this.currentChartSessionKey().timeframe as TimeframeCode] ?? 1) * 60_000,
        bars: () => this.candlesticksStore.data.map((c) => ({ t: c.timestamp_ms, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume })),
      }));
      this.dailyCandleLink = markRaw(new DailyCandleLink({
        getSeries: () => this.ohlcSeriesRef,
        candles: () => this.candlesticksStore.data,
        barMinutes: () => TIMEFRAME_TO_MINUTES[this.currentChartSessionKey().timeframe as TimeframeCode] ?? 1,
        cursorMs: () => (IS_REPLAY ? useReplayStore().cursorMs : Number.POSITIVE_INFINITY),
      }));
      this.gamePlanLink = markRaw(new GamePlanChartLink({
        getSeries: () => this.ohlcSeriesRef,
        getSymbol: () => this.currentMarketStore.symbol,
        candles: () => this.candlesticksStore.data,
        lastBar: () => {
          const bars = this.candlesticksStore.data;
          const bar = IS_REPLAY ? barAtOrBefore(bars, useReplayStore().cursorMs) : bars.length ? bars[bars.length - 1] : null;
          return bar ? { t: bar.timestamp_ms, close: Number(bar.close) } : null;
        },
      }));
    }
    this.chartSession = markRaw(createChartSession(this.createChartSessionAdapter()));
    this.syncChartSession();
  },

  mounted(): void {
    this.initializeChartComponent();
    if (IS_REPLAY) {
      this.$watch(() => useReplayStore().cursorMs, () => this.renderReplay(true));
    }
  },

  beforeUnmount(): void {
    void this.chartSession?.stop();
    if (this.crosshairRafId !== null) {
      cancelAnimationFrame(this.crosshairRafId);
      this.crosshairRafId = null;
    }
    if (this.visibleRangeRafId !== null) {
      cancelAnimationFrame(this.visibleRangeRafId);
      this.visibleRangeRafId = null;
    }
    if (this.indicatorFlushRafId !== null) {
      cancelAnimationFrame(this.indicatorFlushRafId);
      this.indicatorFlushRafId = null;
    }
    this.pendingIndicatorMessages.clear();
    if (this.indicatorMessageHandler) {
      wsService.off('indicatorUpdate', this.indicatorMessageHandler);
      this.indicatorMessageHandler = null;
    }
    if (this.wheelSettleTimer !== null) {
      clearTimeout(this.wheelSettleTimer);
      this.wheelSettleTimer = null;
    }
    this.cancelMeasurementOverlay();
    this.setMeasurementPaneElement(null);
    this.positionTool?.destroy();
    this.retraceTool?.destroy();
    this.drawTool?.destroy();
    this.gamePlanLink?.destroy();
    this.cmeNapLink?.destroy();
    this.dailyCandleLink?.destroy();
    this.gexLink?.destroy();
    this.perpLineLink?.destroy();
    this.tickLadderLink?.destroy();
    const chartContainer = this.getChartContainer();
    if (chartContainer) {
      chartContainer.removeEventListener("wheel", this.onWheelPassive);
    }
    this.indicatorsStore.configureHistoryCoverage(null);
    this.chartInfrastructure.cleanup();
  },

  methods: {
    createChartSessionAdapter(): ChartSessionSubscriptionsAdapter {
      this.indicatorsStore.configureHistoryCoverage({
        batchSize: this.indicatorBatchSize,
        getLoadedCandleRange: () => {
          const key = this.currentChartSessionKey();
          return key.timeframe ? this.getIndicatorLoadedCandleRange(key.timeframe) : null;
        },
      });

      const indicatorCoverageOptions = (key: ChartSessionKey) => ({
        batchSize: this.indicatorBatchSize,
        getLoadedCandleRange: () => this.getIndicatorLoadedCandleRange(key.timeframe),
      });

      return {
        // Replay plays back stored bars: no live candles.
        subscribeCandles: (key) => IS_REPLAY ? undefined : wsService.send("subscribeCandles", {
          symbol: key.symbol,
          timeframe: key.timeframe,
        }),
        unsubscribeCandles: (key) => IS_REPLAY ? undefined : wsService.send("unsubscribeCandles", {
          symbol: key.symbol,
          timeframe: key.timeframe,
        }),
        onCandleUpdate: (handler) => {
          wsService.on("candleUpdate", handler);
        },
        offCandleUpdate: (handler) => {
          wsService.off("candleUpdate", handler);
        },
        fetchCandles: (key) => fetchHistoricalCandles(key.symbol, key.timeframe, {
          limit: this.candlesFetchLimit,
          exchange: key.exchange,
          ...(IS_REPLAY ? { endMs: replayEndMs() } : {}),
        }),
        renderCandles: (_key, candles) => {
          this.candlesticksStore.replace(candles);
          if (IS_REPLAY) {
            this.renderReplay(true);
            return;
          }
          this.renderCandlesticks(this.candlesticksStore.data, {
            scrollToRealtime: this.shouldScrollToRealTime,
          });
        },
        requestIndicators: (key) => {
          this.indicatorsStore.requestAllIndicators(
            key.symbol,
            key.timeframe,
            key.exchange,
            indicatorCoverageOptions(key),
          );
        },
        unsubscribeIndicators: () => this.indicatorsStore.unsubscribeAllLive(),
        getOldestCandleTimestampMs: () => {
          return this.candlesticksStore.data[0]?.timestamp_ms ?? null;
        },
        fetchOlderCandles: (key, endMs) => fetchHistoricalCandles(key.symbol, key.timeframe, {
          endMs,
          limit: this.candlesFetchLimit,
          exchange: key.exchange,
        }),
        prependOlderCandles: (_key, candles) => {
          this.candlesticksStore.prepend(candles);
        },
        renderOlderCandles: (key) => {
          if (IS_REPLAY) this.renderReplay(false);
          else this.renderCandlesticks(this.candlesticksStore.data);
          void this.indicatorsStore.ensureCoverageForAll(
            key.symbol,
            key.timeframe,
            key.exchange,
            indicatorCoverageOptions(key),
          );
        },
        requestOlderIndicators: (key) => {
          return this.indicatorsStore.ensureCoverageForAll(
            key.symbol,
            key.timeframe,
            key.exchange,
            indicatorCoverageOptions(key),
          );
        },
        resetIndicatorHistory: () => {
          this.indicatorsStore.resetHistoryFlags();
        },
        reportCandleFetchError: (_key, error) => {
          console.error('Failed to fetch candlestick data:', error);
        },
        reportOlderCandleFetchError: (_key, error) => {
          console.error('Failed to fetch older candlestick data:', error);
        },
        reportOlderIndicatorFetchError: (_key, error) => {
          console.error('Failed to fetch older indicator data:', error);
        },
        reportLiveTailBufferOverflow: (key, candle) => {
          console.error('Live candle tail buffer overflow; refetching chart session.', {
            candle,
            key,
          });
        },
        reportSubscriptionError: (operation, _key, error) => {
          console.error(`Failed to ${operation} candle subscription:`, error);
        },
      };
    },

    applyDisplayTimeZone(): void {
      this.chartInfrastructure.setDisplayTimeZone(
        displayTimeZoneForTimeframe(this.currentTimeframeStore.value),
      );
    },

    initializeChartComponent(): void {
      this.chartInfrastructure.init(this.getChartContainer());
      this.applyDisplayTimeZone();
      void this.syncBacktestOverlayTarget();
      this.subscribeCrosshairMove(this.onCrosshairMove);
      this.subscribeVisibleLogicalRangeChange(this.onVisibleLogicalRangeChange);
      const chartContainer = this.getChartContainer();
      if (chartContainer) {
        chartContainer.addEventListener("wheel", this.onWheelPassive, { passive: true });
      }
      this.applyInteractionMode();
      this.indicatorMessageHandler = (message) => {
        if (!message?.clientIndicatorId) return;
        this.pendingIndicatorMessages.set(message.clientIndicatorId, message);
        this.scheduleIndicatorFlush();
      };
      wsService.on("indicatorUpdate", this.indicatorMessageHandler);
    },

    getChartContainer(): HTMLElement | null {
      const chartContainer = this.$refs.chartContainer;
      return chartContainer instanceof HTMLElement ? chartContainer : null;
    },

    setMeasurementPaneElement(paneElement: HTMLElement | null): void {
      if (this.measurementPaneElement === paneElement) {
        return;
      }

      if (this.measurementPaneElement) {
        this.measurementPaneElement.removeEventListener(
          "pointerdown",
          this.onMeasurementPointerDown,
          true,
        );
      }

      this.measurementPaneElement = paneElement;

      if (paneElement) {
        paneElement.addEventListener("pointerdown", this.onMeasurementPointerDown, {
          capture: true,
        });
      }
    },

    /** Point the risk-to-reward tool at the current symbol and fetch its contract size from MT5. */
    syncPositionToolMarket(): void {
      const symbol = this.currentMarketStore.symbol;
      this.positionTool?.setMarket(symbol, this.currentMarketMinMove);
      this.retraceTool?.setSymbol(symbol);
      this.drawTool?.setSymbol(symbol);
      this.gexLink?.refresh();
      this.perpLineLink?.refresh();
      this.tickLadderLink?.refresh();
      if (symbol) {
        void fetchBrokerSymbolSpec(symbol).then((spec) => this.positionTool?.setBrokerSpec(symbol, spec));
      }
    },

    applyInteractionMode(): void {
      this.chartInfrastructure.setMouseDragScrollEnabled(this.interactionMode !== 'measure');
      const mode = this.interactionMode;
      this.positionTool?.setPlacing(mode === 'long' || mode === 'short' ? mode : null);
      this.retraceTool?.setPlacing(mode === 'retrace');
      if (mode !== 'pan') this.drawTool?.setTool(null);

      if (this.interactionMode !== 'measure') {
        this.cancelMeasurementOverlay();
      }
    },

    onMeasurementPointerDown(event: PointerEvent): void {
      if (!this.canStartMeasurement(event)) {
        return;
      }

      const endpoint = this.resolveMeasurementEndpoint(event);
      if (!endpoint) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      this.activeMeasurement = {
        anchorPrice: endpoint.price,
        anchorLogical: endpoint.logical,
        minMove: this.currentMarketMinMove ?? 0,
      };
      this.addMeasurementWindowListeners();
      this.updateMeasurementOverlay(endpoint);
    },

    onMeasurementPointerMove(event: PointerEvent): void {
      if (!this.activeMeasurement) {
        return;
      }

      if (event.buttons !== 1) {
        this.cancelMeasurementOverlay();
        return;
      }

      const endpoint = this.resolveMeasurementEndpoint(event);
      if (endpoint) {
        this.updateMeasurementOverlay(endpoint);
      }
    },

    onMeasurementPointerRelease(): void {
      this.cancelMeasurementOverlay();
    },

    onMeasurementKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        this.cancelMeasurementOverlay();
      }
    },

    onMeasurementWindowBlur(): void {
      this.cancelMeasurementOverlay();
    },

    canStartMeasurement(event: PointerEvent): boolean {
      return (
        this.interactionMode === 'measure' &&
        event.button === 0 &&
        event.buttons === 1 &&
        this.activeMeasurement === null &&
        this.candlesticksStore.data.length > 0 &&
        this.ohlcSeriesRef !== null &&
        this.measurementPaneElement !== null
      );
    },

    resolveMeasurementEndpoint(event: PointerEvent): MeasurementEndpoint | null {
      const paneElement = this.measurementPaneElement;
      if (!paneElement) {
        return null;
      }

      const paneRect = paneElement.getBoundingClientRect();
      const x = event.clientX - paneRect.left;
      const y = event.clientY - paneRect.top;
      const price = this.chartInfrastructure.coordinateToCandlestickPrice(y);
      const logical = this.chartInfrastructure.coordinateToLogical(x);

      if (
        price === null ||
        logical === null ||
        !Number.isFinite(price) ||
        !Number.isFinite(logical)
      ) {
        return null;
      }

      return { price, logical };
    },

    updateMeasurementOverlay(endpoint: MeasurementEndpoint): void {
      const measurement = this.activeMeasurement;
      if (!measurement) {
        return;
      }

      this.chartInfrastructure.setCandlestickMeasurementOverlay(
        buildMeasurementOverlayModel({
          anchorPrice: measurement.anchorPrice,
          endpointPrice: endpoint.price,
          anchorLogical: measurement.anchorLogical,
          endpointLogical: endpoint.logical,
          minMove: measurement.minMove,
        }),
      );
    },

    addMeasurementWindowListeners(): void {
      window.addEventListener("pointermove", this.onMeasurementPointerMove);
      window.addEventListener("pointerup", this.onMeasurementPointerRelease);
      window.addEventListener("pointercancel", this.onMeasurementPointerRelease);
      window.addEventListener("keydown", this.onMeasurementKeyDown);
      window.addEventListener("blur", this.onMeasurementWindowBlur);
    },

    removeMeasurementWindowListeners(): void {
      window.removeEventListener("pointermove", this.onMeasurementPointerMove);
      window.removeEventListener("pointerup", this.onMeasurementPointerRelease);
      window.removeEventListener("pointercancel", this.onMeasurementPointerRelease);
      window.removeEventListener("keydown", this.onMeasurementKeyDown);
      window.removeEventListener("blur", this.onMeasurementWindowBlur);
    },

    cancelMeasurementOverlay(): void {
      if (!this.activeMeasurement) {
        return;
      }

      this.activeMeasurement = null;
      this.removeMeasurementWindowListeners();
      this.chartInfrastructure.clearCandlestickMeasurementOverlay();
    },

    getSeries() {
      return this.chartInfrastructure.getSeries();
    },

    async syncBacktestOverlayTarget(): Promise<void> {
      const paneHtmlElement = await this.chartInfrastructure.chartManager.getPaneHtmlElement(0);
      this.setMeasurementPaneElement(paneHtmlElement);
      this.positionTool?.setPane(paneHtmlElement);
      this.positionTool?.syncSeries();
      this.retraceTool?.setPane(paneHtmlElement);
      this.retraceTool?.syncSeries();
      this.drawTool?.setPane(paneHtmlElement);
      this.drawTool?.syncSeries();
      this.gamePlanLink?.syncSeries();
      this.dailyCandleLink?.syncSeries();
      this.gexLink?.syncSeries();
      this.perpLineLink?.syncSeries();
      this.tickLadderLink?.syncSeries();
      this.backtestOverlayTarget = paneHtmlElement
        ? getOrCreatePaneOverlayWrapper(paneHtmlElement)
        : null;
    },

    addCandlestickData(
      data: readonly ChartCandle[],
      seriesOptions: CandlestickSeriesPartialOptions = {},
    ): ManagedSeriesApi | null {
      return this.chartInfrastructure.addCandlestickData(data, seriesOptions);
    },

    updateCandlestick(candle: ChartOhlcPoint): boolean {
      return this.chartInfrastructure.updateCandlestick(candle);
    },

    setMinMove(minMove: number): boolean {
      return this.chartInfrastructure.setMinMove(minMove);
    },

    subscribeCrosshairMove(callback: (param: MouseEventParams<Time>) => void): void {
      this.chartInfrastructure.subscribeCrosshairMove(callback);
    },

    subscribeVisibleLogicalRangeChange(callback: (range: ChartLogicalRange | null) => void): void {
      this.chartInfrastructure.subscribeVisibleLogicalRangeChange(callback);
    },

    scrollToRealTime(): void {
      this.chartInfrastructure.scrollToRealTime();
    },

    onWheelPassive(): void {
      this.lastWheelTs = performance.now();
      if (this.wheelSettleTimer !== null) {
        clearTimeout(this.wheelSettleTimer);
      }
      this.wheelSettleTimer = setTimeout(() => {
        this.wheelSettleTimer = null;
        if (this.latestVisibleRange) {
          this.onVisibleLogicalRangeChange(this.latestVisibleRange);
        }
      }, WHEEL_SETTLE_MS + 20);
    },

    scheduleIndicatorFlush(): void {
      if (this.indicatorFlushRafId !== null) return;
      this.indicatorFlushRafId = requestAnimationFrame(() => {
        this.indicatorFlushRafId = null;
        this.flushIndicatorUpdates();
      });
    },

    flushIndicatorUpdates(): void {
      if (this.pendingIndicatorMessages.size === 0) return;

      for (const [indicatorId, message] of this.pendingIndicatorMessages.entries()) {
        const point = this.indicatorsStore.handleLiveUpdate(message);
        if (!point) continue;
        this.indicatorManager.updateIndicatorSeriesPoint(indicatorId, point);
      }
      this.pendingIndicatorMessages.clear();
    },

    currentChartSessionKey(): ChartSessionKeyInput {
      return {
        symbol: this.currentMarketStore.symbol,
        exchange: this.currentMarketStore.exchange,
        timeframe: this.currentTimeframeStore.value,
      };
    },

    syncChartSession(): void {
      void this.chartSession?.setSession(this.currentChartSessionKey(), (message) => {
        this.updateCurrentCandle(message);
      });
    },

    renderCandlesticks(
      data: readonly ChartCandle[],
      { scrollToRealtime = false }: RenderCandlestickOptions = {},
    ): void {
      const minMove = this.currentMarketMinMove;
      if (minMove && minMove > 0) {
        this.seriesOptions.priceFormat = {
          type: "price",
          minMove,
          precision: Math.log10(1 / minMove),
        };
      }

      this.ohlcSeriesRef = this.addCandlestickData(data, this.seriesOptions);
      this.cmeNapLink?.refresh(false);
      this.drawTool?.refresh();
      this.gexLink?.redraw();
      this.perpLineLink?.redraw();
      this.tickLadderLink?.redraw();
      void this.syncBacktestOverlayTarget();
      this.refreshBacktestMarkers();

      if (scrollToRealtime) {
        this.scrollToRealTime();
        setTimeout(() => {
          this.shouldScrollToRealTime = false;
        }, 100);
      }
    },

    /** Replay: draw bars up to the cursor and cover what comes after. */
    renderReplay(scrollToCursor: boolean): void {
      const replay = useReplayStore();
      const all = this.candlesticksStore.data;
      const shown = all.filter((c) => c.timestamp_ms <= replay.cursorMs);
      this.renderCandlesticks(shown.length ? shown : all.slice(0, 1));
      const series = this.ohlcSeriesRef;
      if (series && !this.replayCurtain) {
        this.replayCurtain = markRaw(new ReplayCurtainPrimitive("#131722"));
        series.attachPrimitive(this.replayCurtain);
        this.gamePlanLink?.reattach();
        this.dailyCandleLink?.reattach();
        this.gexLink?.reattach();
        this.perpLineLink?.reattach();
        this.tickLadderLink?.reattach();
      }
      this.replayExtras();
      if (scrollToCursor || replay.playing) this.scrollToRealTime();
    },

    /** Replay: step through the candles and the CME-closed overlay's points, and hide what's after the cursor. */
    replayExtras(): void {
      const replay = useReplayStore();
      const napTimes = this.cmeNapLink?.times() ?? [];
      const candleTimes = this.candlesticksStore.data.map((c) => c.timestamp_ms);
      replay.barTimes = napTimes.length ? [...new Set([...candleTimes, ...napTimes])].sort((a, b) => a - b) : candleTimes;
      let last = -Infinity;
      for (const t of replay.barTimes) { if (t <= replay.cursorMs) last = t; else break; }
      this.replayCurtain?.setLastTime(Number.isFinite(last) ? Math.floor(last / 1000) : null);
    },

    updateCurrentCandle(candle: CandleUpdateMessage): void {
      if (IS_REPLAY) return;
      this.backfillLiveGap(candle);
      this.candlesticksStore.updateCandle(candle);
      this.updateCandlestick({
        timestamp_ms: candle.timestamp_ms,
        time: Math.floor(candle.timestamp_ms / 1000),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
      });
      this.tickLadderLink?.redraw();
      this.refreshBacktestMarkers();
    },

    /**
     * A live bar that lands more than one bar after the last loaded one means bars were stored
     * while this chart was open (e.g. the broker back-filled after a reconnect or the session
     * open). Fetch that stretch once and slot it in, so the chart has no false gap.
     */
    backfillLiveGap(candle: CandleUpdateMessage): void {
      const bars = this.candlesticksStore.data;
      const last = bars[bars.length - 1];
      const key = this.currentChartSessionKey();
      if (!last || !key.symbol || !key.timeframe) return;
      const step = (TIMEFRAME_TO_MINUTES[key.timeframe as TimeframeCode] ?? 1) * 60_000;
      if (candle.timestamp_ms - last.timestamp_ms <= step) return;
      if (this.liveGapFetchedFrom === last.timestamp_ms) return;
      this.liveGapFetchedFrom = last.timestamp_ms;
      const symbol = key.symbol;
      const timeframe = key.timeframe;
      void fetchHistoricalCandles(symbol, timeframe, {
        startMs: last.timestamp_ms + step,
        endMs: candle.timestamp_ms - 1,
        limit: this.candlesFetchLimit,
        exchange: key.exchange,
      }).then((candles) => {
        const now = this.currentChartSessionKey();
        if (now.symbol !== symbol || now.timeframe !== timeframe) return;
        if (this.candlesticksStore.merge(candles) > 0) {
          this.renderCandlesticks(this.candlesticksStore.data);
        }
      }).catch((error: unknown) => {
        console.error('Failed to fill the gap before a live candle:', error);
      });
    },

    getBacktestLoadedCandleRange(): LoadedCandleRange | null {
      if (this.candlesticksStore.data.length === 0) {
        return null;
      }

      let startMs = Number.POSITIVE_INFINITY;
      let endMs = Number.NEGATIVE_INFINITY;

      for (const candle of this.candlesticksStore.data) {
        startMs = Math.min(startMs, candle.timestamp_ms);
        endMs = Math.max(endMs, candle.timestamp_ms);
      }

      return { startMs, endMs };
    },

    refreshBacktestMarkers(): void {
      this.hoveredBacktestMarker = null;
      this.backtestMarkerDetails.clear();
      const range = this.getBacktestLoadedCandleRange();

      if (!this.backtestOverlayStore.selectedRun || !range) {
        this.chartInfrastructure.setCandlestickMarkers([]);
        this.chartInfrastructure.setCandlestickProtectiveLines([]);
        return;
      }

      const trades = this.backtestOverlayStore.getClosedTradesForRange(range.startMs, range.endMs);
      for (const trade of trades) {
        for (const kind of ['entry', 'exit'] as const) {
          this.backtestMarkerDetails.set(
            `${trade.trade_id}:${kind}`,
            formatBacktestMarkerDetails(trade, kind, this.currentMarketMinMove),
          );
        }
      }
      this.chartInfrastructure.setCandlestickMarkers(
        buildBacktestTradeMarkers(trades, range, this.currentMarketMinMove),
      );
      this.chartInfrastructure.setCandlestickProtectiveLines(
        buildBacktestProtectiveLineSegments(trades),
      );
    },

    removeBacktestOverlay(): void {
      this.backtestOverlayStore.clearOverlay();
      this.refreshBacktestMarkers();
    },

    onCrosshairMove(param: MouseEventParams<Time>): void {
      try {
        const validCrosshairPoint = this.isValidCrosshairPoint(param);
        this.hoveredBacktestMarker = validCrosshairPoint &&
          (param.paneIndex === undefined || param.paneIndex === 0) &&
          typeof param.hoveredObjectId === 'string'
          ? this.backtestMarkerDetails.get(param.hoveredObjectId) ?? null
          : null;
        if (!validCrosshairPoint) {
          return;
        }

        this.latestCrosshairParam = param;
        if (this.crosshairRafId !== null) return;

        this.crosshairRafId = requestAnimationFrame(() => {
          this.crosshairRafId = null;
          const current = this.latestCrosshairParam;
          if (!current) return;

          const bar = this.ohlcSeriesRef ? current.seriesData.get(this.ohlcSeriesRef) : null;
          if (!isOhlcLegendPoint(bar)) return;

          this.updateLegend(bar);
        });
      } catch (error) {
        console.log("Error in crosshair move handler:", error);
      }
    },

    updateLegend(bar: OhlcLegendPoint): void {
      if (this.$refs.legendOpen instanceof HTMLElement) {
        this.$refs.legendOpen.textContent = String(bar.open ?? "-");
      }
      if (this.$refs.legendHigh instanceof HTMLElement) {
        this.$refs.legendHigh.textContent = String(bar.high ?? "-");
      }
      if (this.$refs.legendLow instanceof HTMLElement) {
        this.$refs.legendLow.textContent = String(bar.low ?? "-");
      }
      if (this.$refs.legendClose instanceof HTMLElement) {
        this.$refs.legendClose.textContent = String(bar.close ?? "-");
      }
    },

    onVisibleLogicalRangeChange(newVisibleLogicalRange: ChartLogicalRange | null): void {
      this.latestVisibleRange = newVisibleLogicalRange;
      if (this.visibleRangeRafId !== null) return;

      this.visibleRangeRafId = requestAnimationFrame(() => {
        this.visibleRangeRafId = null;
        const range = this.latestVisibleRange;
        if (!range) return;

        const ohlc = this.getSeries().get('ohlc');
        if (!ohlc) return;

        const barsInfo = ohlc.series.barsInLogicalRange(range);
        if (barsInfo === null) return;
        const now = performance.now();
        if ((now - this.lastWheelTs) < WHEEL_SETTLE_MS) {
          return;
        }

        this.chartSession?.requestOlderHistory({
          barsBefore: barsInfo.barsBefore,
          nowMs: now,
          scrollToRealtime: this.shouldScrollToRealTime,
        });
      });
    },

    isValidCrosshairPoint(
      param: MouseEventParams<Time> | undefined,
    ): param is MouseEventParams<Time> & { time: Time; point: Point } {
      return (
        param !== undefined &&
        param.time !== undefined &&
        param.point !== undefined &&
        param.point.x >= 0 &&
        param.point.y >= 0
      );
    },

    getAllIndicators() {
      return this.indicatorsStore.all;
    },

    getIndicatorLoadedCandleRange(timeframe: string) {
      const firstCandle = this.candlesticksStore.data[0];
      const lastCandle = this.candlesticksStore.data[this.candlesticksStore.data.length - 1];
      if (!firstCandle || !lastCandle) return null;

      return {
        oldestTimestampMs: firstCandle.timestamp_ms,
        newestTimestampMs: lastCandle.timestamp_ms,
        exclusiveEndMs: lastCandle.timestamp_ms + timeframeToMinutes(timeframe) * 60_000,
      };
    },
  },
});
</script>

<style scoped>
#chart-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
}

.chart-container {
  width: 100%;
  height: 100%;
}

.chart-container--measure-mode,
.chart-container--measure-mode :deep(*) {
  cursor: crosshair;
}

.backtest-overlay-container {
  margin-bottom: 8px;
}

.backtest-marker-legend,
.backtest-marker-details {
  padding: 6px 12px;
  color: #cbd5e1;
  font-size: 12px;
  background: rgba(19, 23, 34, 0.95);
  border-radius: 4px;
  pointer-events: none;
}

.backtest-marker-details {
  margin-top: 4px;
  color: #f8fafc;
}

.backtest-overlay-panel {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 300px;
  width: min(350px, calc(100vw - 20px));
  max-width: 100%;
  padding: 8px 12px;
  color: #cbd5e1;
  font-size: 14px;
  line-height: 1.3;
  background: rgba(19, 23, 34, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 8px;
}

.backtest-overlay-details {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  flex: 1 1 auto;
  gap: 4px 8px;
  min-width: 0;
}

.backtest-overlay-title {
  font-weight: 700;
  color: #f8fafc;
}

.backtest-overlay-context {
  flex: 1 1 160px;
  min-width: 0;
  overflow: hidden;
  color: #cbd5e1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.backtest-overlay-remove {
  flex: 0 0 auto;
  color: #f8fafc;
}

.backtest-overlay-remove:hover {
  color: #e98b8b;
}

.legend {
  position: absolute;
  top: 50px;
  left: 10px;
}

.legend-value {
  margin-right: 10px;
}
</style>
