"""Futures vs Hyperliquid perp: how far the perp is from its usual spot.

ES sits about 20-25 points above the SP500 perp (NQ above XYZ100) all day: futures carry a premium
over the cash index, the perp follows the cash index. That gap is not lag. The normal gap is the
median of (futures - perp) over the last 120 one-minute bars both traded; lag is the gap now minus
that. The chart's purple I (frontend/src/utils/perpGap.ts) uses the same rule.
"""

from __future__ import annotations

from statistics import median
from typing import Iterable

NORMAL_WINDOW_MIN = 120
MIN_MATCHED = 10
IN_SYNC_PTS = {"SP500": 1.0, "XYZ100": 4.0}


def normal_gap(
    fut: Iterable[tuple[int, float]], perp: Iterable[tuple[int, float]]
) -> tuple[float, int] | None:
    """(median of futures - perp over shared minutes, minutes used), or None with fewer than 10."""
    p = dict(perp)
    gaps = [c - p[t] for t, c in fut if t in p]
    if len(gaps) < MIN_MATCHED:
        return None
    return float(median(gaps)), len(gaps)


def lag_text(lag: float, symbol: str) -> str:
    a = f"{abs(lag):.2f}"
    if abs(lag) < IN_SYNC_PTS.get(symbol, 1.0):
        return f"in step · perp {'−' if lag >= 0 else '+'}{a} pts from normal"
    if lag > 0:
        return f"perp {a} pts below normal · futures ahead ▲"
    return f"perp {a} pts above normal · futures ahead ▼"
