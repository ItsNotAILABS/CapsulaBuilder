"""Position and exposure math for the policy kernel.

The THESIS policy kernel decides on Actions carrying fields like
`resulting_leverage_bps`, `resulting_protocol_exposure_bps`, and
`resulting_liquid_reserve_bps`. Those numbers have to come from somewhere
real: this module computes them from actual positions and equity.

Notional aggregation runs through MatDaemon's matmul (|q| . |p|), so the
portfolio-level linear algebra rides the verified compute plane.

Positions are (quantity, price) pairs with signed quantities (negative =
short). Prices must be real marks; equity must be the real account value.
"""

from __future__ import annotations

from typing import Dict, List

import numpy as np

import matdaemon as md


def notional(quantities: List[float], prices: List[float]) -> float:
    """Total absolute notional = sum |q_i * p_i|, via MatDaemon matmul."""
    if len(quantities) != len(prices):
        raise ValueError("quantities and prices must align")
    if not quantities:
        raise ValueError("no positions provided")
    q = np.abs(np.asarray(quantities, dtype=np.float64)).reshape(1, -1)
    p = np.abs(np.asarray(prices, dtype=np.float64)).reshape(-1, 1)
    if np.any(p <= 0):
        raise ValueError("prices must be positive")
    return float(md.matmul(q, p, backend="numpy")[0, 0])


def leverage_bps(total_notional: float, equity: float) -> float:
    """Notional / equity in bps (10_000 = 1x)."""
    if equity <= 0:
        raise ValueError("equity must be positive; got %r" % (equity,))
    if total_notional < 0:
        raise ValueError("notional must be non-negative")
    return total_notional / equity * 10_000.0


def concentration(quantities: List[float], prices: List[float]) -> Dict[str, float]:
    """How much of the book sits in how few names.

    Returns top-1 share of notional and the Herfindahl index (sum of squared
    shares; 1.0 = single-name book, -> 0 = perfectly spread).
    """
    total = notional(quantities, prices)
    if total == 0:
        raise ValueError("zero notional: concentration is undefined on a flat book")
    notionals = np.abs(np.asarray(quantities, dtype=np.float64)) * np.asarray(prices, dtype=np.float64)
    shares = notionals / total
    return {
        "top1_share": float(np.max(shares)),
        "hhi": float(np.sum(shares ** 2)),
        "n_positions": len(quantities),
    }


def drawdown_from_peak(equity_series: List[float]) -> float:
    """Current drawdown from the trailing equity peak, in decimal >= 0."""
    if len(equity_series) < 1:
        raise ValueError("need at least one equity print")
    eq = np.asarray(equity_series, dtype=np.float64)
    if np.any(eq <= 0):
        raise ValueError("equity prints must be positive")
    peak = float(np.max(eq))
    current = float(eq[-1])
    return (peak - current) / peak


def protocol_exposure_bps(protocol_notional: float, total_notional: float) -> float:
    """Share of the book on one protocol, in bps — the number the policy
    kernel compares against max_protocol_exposure_bps."""
    if total_notional <= 0:
        raise ValueError("total_notional must be positive")
    if protocol_notional < 0:
        raise ValueError("protocol_notional must be non-negative")
    return protocol_notional / total_notional * 10_000.0


def liquid_reserve_bps(liquid_value: float, total_value: float) -> float:
    """Immediately-liquid value as a share of the book, in bps — the number
    the policy kernel compares against min_liquid_reserve_bps."""
    if total_value <= 0:
        raise ValueError("total_value must be positive")
    if liquid_value < 0:
        raise ValueError("liquid_value must be non-negative")
    return liquid_value / total_value * 10_000.0


def risk_report(quantities: List[float], prices: List[float], equity: float,
                equity_series: List[float], protocol_notional: float = 0.0,
                liquid_value: float = 0.0) -> Dict[str, object]:
    """Full risk snapshot from real positions and equity.

    The *_bps fields are shaped to drop straight into a THESIS Action for
    policy evaluation (resulting_leverage_bps, resulting_protocol_exposure_bps,
    resulting_liquid_reserve_bps).
    """
    total = notional(quantities, prices)
    conc = concentration(quantities, prices)
    return {
        "total_notional": total,
        "equity": equity,
        "leverage_bps": leverage_bps(total, equity),
        "resulting_leverage_bps": leverage_bps(total, equity),
        "resulting_protocol_exposure_bps": protocol_exposure_bps(protocol_notional, total),
        "resulting_liquid_reserve_bps": liquid_reserve_bps(liquid_value, total),
        "top1_share": conc["top1_share"],
        "hhi": conc["hhi"],
        "n_positions": conc["n_positions"],
        "drawdown": drawdown_from_peak(equity_series),
        "drawdown_bps": drawdown_from_peak(equity_series) * 10_000.0,
    }
