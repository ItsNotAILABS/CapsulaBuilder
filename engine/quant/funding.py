"""Funding-rate computation.

A perpetual future never settles, so the funding rate is the tether that
keeps it near spot:

    funding_rate = clamp(premium_index + interest_rate, -cap, +cap)

Positive means longs pay shorts. The *level* tells you positioning;
the *velocity* (rate of change per hour) tells you positioning is moving —
a flip from +0.10%/interval to -0.02%/interval says more than a stable
+0.05% ever will.

All inputs must come from a real venue feed (mark/index prints, the venue's
published funding history). This module does not fetch anything.
"""

from __future__ import annotations

from typing import Dict, List


def funding_rate(premium_index: float, interest_rate: float = 0.0, cap: float = 0.0005) -> float:
    """Clamped funding rate for one funding interval, in decimal (not bps).

    Args:
        premium_index: (mark - index) / index style premium, in decimal.
        interest_rate: venue interest-rate component per interval, in decimal.
        cap: absolute clamp per interval, in decimal (default 0.0005 = 5 bps).

    Returns:
        The funding rate, bounded to [-cap, +cap].
    """
    if cap < 0:
        raise ValueError("cap must be non-negative")
    raw = premium_index + interest_rate
    return max(-cap, min(cap, raw))


def funding_velocity(rates: List[float], interval_hours: float) -> List[float]:
    """Per-interval rate-of-change of the funding rate, in points per hour.

    Args:
        rates: consecutive funding-rate prints, oldest first, in decimal.
        interval_hours: hours between prints (e.g. 8.0 for 8h funding).

    Returns:
        List of velocities, length len(rates) - 1. Positive means funding
        is rising (longs paying more / shorts receiving less).

    Raises:
        ValueError: on fewer than two prints or non-positive interval.
    """
    if len(rates) < 2:
        raise ValueError("funding_velocity needs at least two funding prints; got %d" % len(rates))
    if interval_hours <= 0:
        raise ValueError("interval_hours must be positive")
    return [(b - a) / interval_hours for a, b in zip(rates, rates[1:])]


def funding_flip(rates: List[float]) -> bool:
    """True when the last two funding prints changed sign (positioning flipped)."""
    if len(rates) < 2:
        raise ValueError("funding_flip needs at least two funding prints")
    a, b = rates[-2], rates[-1]
    return (a > 0) != (b > 0) and (a != 0 or b != 0)


def describe(premium_index: float, rates: List[float], interval_hours: float,
             interest_rate: float = 0.0, cap: float = 0.0005) -> Dict[str, object]:
    """One dict with the current rate, its velocity, and flip state.

    `rates` is the venue's published funding history (oldest first); the
    current rate is recomputed from `premium_index` rather than trusted
    from the last print, so a stale history cannot silently pass.
    """
    rate = funding_rate(premium_index, interest_rate, cap)
    full = list(rates) + [rate]
    vel = funding_velocity(full, interval_hours)
    vel_bps_h = [v * 10_000.0 for v in vel]
    return {
        "funding_rate": rate,
        "funding_rate_bps": rate * 10_000.0,
        "velocity_per_hour": vel[-1],
        "velocity_bps_per_hour": vel_bps_h[-1],
        "flipped": funding_flip(full),
        "cap": cap,
        "interval_hours": interval_hours,
    }
