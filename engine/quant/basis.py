"""Mark-vs-index basis.

The basis is the premium (or discount) of the tradable mark over the index:

    basis_bps = (mark - index) / index * 10_000

Positive = premium (mark above index). A persistent premium is what
funding charges longs for; a persistent discount pays them. Detection of
persistence — N consecutive prints beyond a threshold in one direction —
is the signal; a single print is noise.

Mark and index must come from a real venue feed. This module does not fetch.
"""

from __future__ import annotations

from typing import Dict, List


def basis_bps(mark: float, index: float) -> float:
    """Premium/discount of mark over index, in basis points."""
    if index <= 0:
        raise ValueError("index must be positive; got %r" % (index,))
    if mark < 0:
        raise ValueError("mark must be non-negative; got %r" % (mark,))
    return (mark - index) / index * 10_000.0


def premium_discount(mark: float, index: float) -> Dict[str, object]:
    """Basis with a human side label."""
    b = basis_bps(mark, index)
    side = "premium" if b > 0 else ("discount" if b < 0 else "flat")
    return {"basis_bps": b, "side": side, "mark": mark, "index": index}


def persistent_premium(basis_series_bps: List[float], threshold_bps: float,
                       min_intervals: int) -> Dict[str, object]:
    """True when the trailing `min_intervals` prints all sit beyond
    `threshold_bps` in the same direction.

    Args:
        basis_series_bps: consecutive basis prints, oldest first.
        threshold_bps: absolute bps level that counts as "away from index".
        min_intervals: how many consecutive trailing prints must qualify.

    Raises:
        ValueError: when the series is shorter than min_intervals —
            a short series is not evidence, and we do not pretend it is.
    """
    if min_intervals < 1:
        raise ValueError("min_intervals must be >= 1")
    if len(basis_series_bps) < min_intervals:
        raise ValueError(
            "need at least %d basis prints to judge persistence; got %d"
            % (min_intervals, len(basis_series_bps))
        )
    tail = basis_series_bps[-min_intervals:]
    up = all(b > threshold_bps for b in tail)
    down = all(b < -threshold_bps for b in tail)
    direction = "premium" if up else ("discount" if down else "none")
    return {
        "persistent": up or down,
        "direction": direction,
        "threshold_bps": threshold_bps,
        "intervals": min_intervals,
        "tail_bps": tail,
    }
