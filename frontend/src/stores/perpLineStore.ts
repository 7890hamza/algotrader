import { defineStore } from 'pinia';
import { ref } from 'vue';

import { getStoredState, setStoredState } from '@/utils/localStorage';

const VISIBLE_KEY = 'algotrader_perp_line_visible';

/** On / off for the futures vs Hyperliquid perp price lines and the purple gap I. */
export const usePerpLineStore = defineStore('perpLine', () => {
  const visible = ref<boolean>(getStoredState<boolean>(VISIBLE_KEY) ?? false);
  /** one line for the top bar's tooltip, e.g. 'ES 7,657.50 · SP500 7,630.5 · perp 2.78 pts below normal' */
  const status = ref('');
  function toggle(): void {
    visible.value = !visible.value;
    setStoredState(VISIBLE_KEY, visible.value);
  }
  return { visible, status, toggle };
});
