import { defineStore } from 'pinia';
import { ref } from 'vue';

import { getStoredState, setStoredState } from '@/utils/localStorage';

const VISIBLE_KEY = 'algotrader_tick_ladder_visible';

/** On / off for the tick ladder: rungs every 0.25 pt beside the price, the tick trail and tick counter. */
export const useTickLadderStore = defineStore('tickLadder', () => {
  const visible = ref<boolean>(getStoredState<boolean>(VISIBLE_KEY) ?? false);
  /** one line for the top bar's tooltip, e.g. '+12 ticks since candle open · $150.00 ES' */
  const status = ref('');
  function toggle(): void {
    visible.value = !visible.value;
    setStoredState(VISIBLE_KEY, visible.value);
  }
  return { visible, status, toggle };
});
