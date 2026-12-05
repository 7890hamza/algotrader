<template>
  <div id="wrapper-select">
    <n-button primary round data-testid="topbar-symbol" @click="openModal('symbolSearch')">
      {{ remote ? (remote.symbol ?? '—') : currentSymbol }}
    </n-button>

    <TimeframeDropdown
      :remote-value="remote ? remote.timeframe : undefined"
      @remote-select="(value: string) => emit('remote-timeframe', value)"
    />

    <n-button round data-testid="topbar-indicator" @click="openModal('indicatorSearch')">Indicator</n-button>

    <n-button
      round
      class="game-plan-button"
      :class="{ 'game-plan-button--active': gamePlanStore.visible }"
      data-testid="topbar-game-plan"
      title="Game plan: today's stat targets, what got hit, and what carried over"
      :aria-pressed="gamePlanStore.visible"
      @click="gamePlanStore.toggle()"
    >Game plan</n-button>

    <n-button
      round
      class="game-plan-button cme-nap-button"
      :class="{ 'cme-nap-button--active': cmeNapStore.visible }"
      data-testid="topbar-cme-closed"
      :title="cmeNapStore.visible && cmeNapStore.status ? cmeNapStore.status : 'CME closed: Hyperliquid\'s price while ES / NQ are shut (2-3 PM PT and weekends)'"
      :aria-pressed="cmeNapStore.visible"
      @click="cmeNapStore.toggle()"
    >CME closed</n-button>

    <n-button
      round
      class="game-plan-button perp-button"
      :class="{ 'perp-button--active': perpLineStore.visible }"
      data-testid="topbar-perp"
      :title="perpLineStore.visible && perpLineStore.status ? perpLineStore.status : 'Perp: ES vs Hyperliquid SP500 / NQ vs XYZ100 price lines, and the purple I showing how far the perp is from its usual spot'"
      :aria-pressed="perpLineStore.visible"
      @click="perpLineStore.toggle()"
    >Perp</n-button>

    <n-button
      round
      class="game-plan-button ticks-button"
      :class="{ 'ticks-button--active': tickLadderStore.visible }"
      data-testid="topbar-ticks"
      :title="tickLadderStore.visible && tickLadderStore.status ? tickLadderStore.status : 'Ticks: rungs every 0.25 pt beside the price, a trail of each live tick step, and ticks since the candle opened in points and dollars'"
      :aria-pressed="tickLadderStore.visible"
      @click="tickLadderStore.toggle()"
    >Ticks</n-button>

    <n-button
      round
      class="game-plan-button daily-candle-button"
      :class="{ 'daily-candle-button--active': dailyCandleStore.visible }"
      data-testid="topbar-daily-candle"
      title="Daily candle: how Austin (levels, stat windows) and Riley (timed boxes, P30/P50/P70) read each day. No trades."
      :aria-pressed="dailyCandleStore.visible"
      @click="dailyCandleStore.toggle()"
    >Daily candle</n-button>
    <span v-if="dailyCandleStore.visible" class="dc-who" data-testid="daily-candle-who">
      <button
        v-for="w in (['austin', 'riley', 'both'] as const)"
        :key="w"
        type="button"
        :class="['dc-who__btn', `dc-who__btn--${w}`, { 'dc-who__btn--on': dailyCandleStore.who === w }]"
        @click="dailyCandleStore.setWho(w)"
      >{{ w === 'austin' ? 'Austin' : w === 'riley' ? 'Riley' : 'Both' }}</button>
    </span>

    <n-button
      round
      class="game-plan-button gex-button"
      :class="{ 'gex-button--active': gexStore.visible }"
      data-testid="topbar-gex"
      title="GEX: where options dealers' hedging pushes price around (call wall, put wall, gamma flip). Run scripts\windows\gex.bat to fetch the levels."
      :aria-pressed="gexStore.visible"
      @click="gexStore.toggle()"
    >GEX</n-button>
    <span v-if="gexStore.visible" class="dc-who" data-testid="gex-mode">
      <button type="button" :class="['dc-who__btn', 'dc-who__btn--both', { 'dc-who__btn--on': gexStore.mode === 'walls' }]" title="STS levels: inner / outer call and put walls, hedge flip, daily pin, VWAP and regime, from QQQ / SPY open interest. Refreshed 5:00, 6:30, 8:00 and 10:00 AM PT." @click="gexStore.setMode('walls')">STS</button>
      <button type="button" :class="['dc-who__btn', 'dc-who__btn--both', { 'dc-who__btn--on': gexStore.mode === 'gamma' }]" title="Gamma exposure from SPX / NDX (gex.bat)" @click="gexStore.setMode('gamma')">Gamma</button>
    </span>

    <n-button
      round
      class="game-plan-button"
      :class="{ 'game-plan-button--active': domStore.visible }"
      data-testid="topbar-memory-dom"
      title="Memory DOM: NinjaTrader's order book, plus what big orders did and how price reacted"
      :aria-pressed="domStore.visible"
      @click="domStore.toggle()"
    >DOM</n-button>

    <span v-if="remote" class="active-chart-note" data-testid="active-chart-note">{{ remote.label ?? 'Right chart' }}</span>

    <div class="chart-interaction-controls" role="group" aria-label="Chart interaction mode">
      <n-button
        size="small"
        round
        class="position-button position-button--long"
        :class="{ 'position-button--active': isChartInteractionModeSelected('long') }"
        data-testid="chart-mode-long"
        title="Long position: click the chart at your entry"
        :aria-pressed="isChartInteractionModeSelected('long')"
        @click="toggleMode('long')"
      >Long</n-button>
      <n-button
        size="small"
        round
        class="position-button position-button--short"
        :class="{ 'position-button--active': isChartInteractionModeSelected('short') }"
        data-testid="chart-mode-short"
        title="Short position: click the chart at your entry"
        :aria-pressed="isChartInteractionModeSelected('short')"
        @click="toggleMode('short')"
      >Short</n-button>
      <n-button
        size="small"
        round
        class="position-button position-button--retrace"
        :class="{ 'position-button--active': isChartInteractionModeSelected('retrace') }"
        data-testid="chart-mode-retrace"
        title="Retrace: click the leg's start, then its end (snaps to the candle's high or low)"
        :aria-pressed="isChartInteractionModeSelected('retrace')"
        @click="toggleMode('retrace')"
      >Retrace</n-button>
      <n-button
        circle
        class="chart-interaction-mode-button"
        :class="{
          'chart-interaction-mode-button--active': isChartInteractionModeSelected('pan'),
        }"
        data-testid="chart-interaction-mode-pan"
        aria-label="Pan mode"
        :aria-pressed="isChartInteractionModeSelected('pan')"
        @click="selectChartInteractionMode('pan')"
      >
        <template #icon>
          <n-icon
            size="20"
            :color="chartInteractionModeIconColor('pan')"
          >
            <HandRightOutline />
          </n-icon>
        </template>
      </n-button>

      <n-button
        circle
        class="chart-interaction-mode-button"
        :class="{
          'chart-interaction-mode-button--active': isChartInteractionModeSelected('measure'),
        }"
        data-testid="chart-interaction-mode-measure"
        aria-label="Measure mode"
        :aria-pressed="isChartInteractionModeSelected('measure')"
        @click="selectChartInteractionMode('measure')"
      >
        <template #icon>
          <n-icon
            size="20"
            :color="chartInteractionModeIconColor('measure')"
          >
            <ResizeOutline />
          </n-icon>
        </template>
      </n-button>
    </div>

    <div v-if="showLayout" class="chart-layout-controls" role="group" aria-label="Chart layout">
      <n-button
        size="small"
        round
        :type="replay.active ? 'warning' : 'default'"
        secondary
        data-testid="open-replay"
        @click="replay.pickerOpen = !replay.pickerOpen"
      >Replay</n-button>
      <n-button
        size="small"
        round
        secondary
        data-testid="open-setups"
        @click="router.push('/setups')"
      >Setups page</n-button>
      <n-button
        size="small"
        round
        :type="chartLayout === 'single' ? 'primary' : 'default'"
        :secondary="chartLayout !== 'single'"
        data-testid="chart-layout-single"
        :aria-pressed="chartLayout === 'single'"
        @click="emit('update:chartLayout', 'single')"
      >1 chart</n-button>
      <n-button
        size="small"
        round
        :type="chartLayout === 'split' ? 'primary' : 'default'"
        :secondary="chartLayout !== 'split'"
        data-testid="chart-layout-split"
        :aria-pressed="chartLayout === 'split'"
        @click="emit('update:chartLayout', 'split')"
      >2 charts</n-button>
      <n-button
        size="small"
        round
        :type="chartLayout === 'quad' ? 'primary' : 'default'"
        :secondary="chartLayout !== 'quad'"
        data-testid="chart-layout-quad"
        :aria-pressed="chartLayout === 'quad'"
        @click="emit('update:chartLayout', 'quad')"
      >4 charts</n-button>
    </div>

    <TopBarModals v-if="!remote" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { useReplayStore } from '@/stores/replayStore';
import { NButton, NIcon } from 'naive-ui';

import {
  DEFAULT_CHART_INTERACTION_MODE,
  type ChartInteractionMode,
} from '@/components/Chart/chartInteractionMode';
import TimeframeDropdown from '@/components/TopBar/TimeframeDropdown.vue';
import TopBarModals from '@/components/TopBar/Modals/TopBarModals.vue';
import { HandRightOutline, ResizeOutline } from '@/icons';
import { useCurrentMarketStore } from '@/stores/currentMarketStore';
import { useDomStore } from '@/stores/domStore';
import { useCmeNapStore } from '@/stores/cmeNapStore';
import { usePerpLineStore } from '@/stores/perpLineStore';
import { useTickLadderStore } from '@/stores/tickLadderStore';
import { useDailyCandleStore } from '@/stores/dailyCandleStore';
import { useGexStore } from '@/stores/gexStore';
import { useGamePlanStore } from '@/stores/gamePlanStore';
import { useModalStore } from '@/stores/modalStore';
import type { ChartLayout } from '@/utils/chartPane';

const router = useRouter();
const replay = useReplayStore();

defineOptions({
  name: 'TheTopBar',
});

const props = withDefaults(defineProps<{
  chartInteractionMode?: ChartInteractionMode;
  chartLayout?: ChartLayout;
  showLayout?: boolean;
  /** The active chart is the second one: its symbol and timeframe, and actions go to it. */
  remote?: { symbol: string | null; timeframe: string; label?: string } | null;
}>(), {
  chartInteractionMode: DEFAULT_CHART_INTERACTION_MODE,
  chartLayout: 'single',
  showLayout: false,
  remote: null,
});

const emit = defineEmits<{
  'update:chartInteractionMode': [mode: ChartInteractionMode];
  'update:chartLayout': [layout: ChartLayout];
  'remote-modal': [name: string];
  'remote-timeframe': [value: string];
}>();

function openModal(name: string): void {
  if (props.remote) emit('remote-modal', name);
  else modalStore.openModal(name);
}

const currentMarketStore = useCurrentMarketStore();
const modalStore = useModalStore();
const gamePlanStore = useGamePlanStore();
const cmeNapStore = useCmeNapStore();
const perpLineStore = usePerpLineStore();
const tickLadderStore = useTickLadderStore();
const dailyCandleStore = useDailyCandleStore();
const gexStore = useGexStore();
const domStore = useDomStore();
const currentSymbol = computed(() => currentMarketStore.symbol);
const selectedChartInteractionModeColor = '#7fe7c4';

function isChartInteractionModeSelected(mode: ChartInteractionMode): boolean {
  return props.chartInteractionMode === mode;
}

function chartInteractionModeIconColor(mode: ChartInteractionMode): string | undefined {
  return isChartInteractionModeSelected(mode) ? selectedChartInteractionModeColor : undefined;
}

function selectChartInteractionMode(mode: ChartInteractionMode): void {
  emit('update:chartInteractionMode', mode);
}

function toggleMode(mode: ChartInteractionMode): void {
  emit('update:chartInteractionMode', props.chartInteractionMode === mode ? 'pan' : mode);
}
</script>

<style scoped>
#wrapper-select {
  flex-shrink: 0;
  margin-bottom: 20px;
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.chart-interaction-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.position-button--long { color: #3fb950; }
.position-button--short { color: #e0574a; }
.position-button--active.position-button--long { background: rgba(63, 185, 80, 0.2); }
.position-button--active.position-button--short { background: rgba(224, 87, 74, 0.2); }
.position-button--retrace { color: #e9c46a; }
.game-plan-button--active { color: #e9c46a; background: rgba(233, 196, 106, 0.15); }
.cme-nap-button--active { color: #c9a6ff; background: rgba(176, 124, 255, 0.16); }
.perp-button--active { color: #f5c518; background: rgba(245, 197, 24, 0.14); }
.ticks-button--active { color: #26a69a; background: rgba(38, 166, 154, 0.14); }
.daily-candle-button--active { color: #f0c27a; background: rgba(227, 163, 61, 0.16); }
.gex-button--active { color: #7fd8a8; background: rgba(47, 182, 124, 0.16); }
.dc-who { display: inline-flex; align-self: center; gap: 2px; padding: 2px; border-radius: 12px; background: rgba(255, 255, 255, 0.06); }
.dc-who__btn { border: 0; background: transparent; color: #9aa3b2; font: inherit; font-size: 12px; padding: 3px 10px; border-radius: 10px; cursor: pointer; }
.dc-who__btn--on.dc-who__btn--austin { color: #e3a33d; background: rgba(227, 163, 61, 0.18); }
.dc-who__btn--on.dc-who__btn--riley { color: #2bb5b0; background: rgba(43, 181, 176, 0.18); }
.dc-who__btn--on.dc-who__btn--both { color: #ffffff; background: rgba(255, 255, 255, 0.14); }
.position-button--active.position-button--retrace { background: rgba(233, 196, 106, 0.2); }

.active-chart-note {
  align-self: center;
  font-size: 12px;
  color: #7fe7c4;
}

.chart-layout-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.chart-interaction-mode-button--active :deep(.n-button__state-border) {
  border: var(--n-border-hover);
}

.chart-interaction-mode-button--active :deep(.n-button__content) {
  color: #7fe7c4;
}
</style>
