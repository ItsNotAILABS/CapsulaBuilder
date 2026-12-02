"""Trailing realized volatility per feed — the VolMark-style anchor.

Realized volatility over a trailing window is the number that prices risk:

    vol = std(log returns) * sqrt(periods_per_year)

The variance is computed through MatDaemon's matmul (demeaned-returns outer
product), so the heavy linear algebra rides the verified compute plane.
Insufficient history raises instead of returning a number — a volatility
quoted from too few prints is worse than no volatility, and downstream
pricing must fail closed on it (same rule as the anchored-pricing program:
missing vol fails the open).

Prices must come from a real feed. This module does not fetch.
"""

from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np

import matdaemon as md


def log_returns(prices: List[float]) -> np.ndarray:
    """Consecutive log returns. Raises on <2 prices or non-positive prices."""
    if len(prices) < 2:
        raise ValueError("need at least 2 prices for returns; got %d" % len(prices))
    p = np.asarray(prices, dtype=np.float64)
    if np.any(p <= 0):
        raise ValueError("prices must be positive for log returns")
    return np.log(p[1:] / p[:-1])


def _variance_via_matdaemon(returns: np.ndarray) -> float:
    """Sample variance computed as (r_demeaned @ r_demeaned.T) / (n - 1)
    through MatDaemon's matmul backend."""
    n = returns.shape[0]
    if n < 2:
        raise ValueError("need at least 2 returns for sample variance; got %d" % n)
    d = (returns - returns.mean()).reshape(1, -1)
    gram = md.matmul(d, d.T, backend="numpy")
    return float(gram[0, 0] / (n - 1))


def realized_vol(prices: List[float], periods_per_year: float,
                 window: Optional[int] = None) -> float:
    """Annualized trailing realized volatility, in decimal (e.g. 0.80 = 80%).

    Args:
        prices: consecutive prints, oldest first.
        periods_per_year: annualization factor (e.g. 365 for daily crypto
            prints, 525600 for minute prints).
        window: trailing number of *returns* to use; None uses all.
            Requires at least `window + 1` prices.

    Raises:
        ValueError: on insufficient history — never a vol from thin air.
    """
    if periods_per_year <= 0:
        raise ValueError("periods_per_year must be positive")
    rets = log_returns(prices)
    if window is not None:
        if window < 2:
            raise ValueError("window must be >= 2 returns")
        if len(rets) < window:
            raise ValueError(
                "need at least %d prices for a %d-return window; got %d"
                % (window + 1, window, len(prices))
            )
        rets = rets[-window:]
    var = _variance_via_matdaemon(rets)
    return float(np.sqrt(var * periods_per_year))


def vol_mark(feed_id: str, prices: List[float], window: int,
             periods_per_year: float) -> Dict[str, object]:
    """The anchor value a keeper would post for one feed: feed id, window,
    observation count, and trailing realized vol. This computes the value;
    posting it anywhere is someone else's job."""
    if not feed_id:
        raise ValueError("feed_id must be non-empty")
    vol = realized_vol(prices, periods_per_year, window=window)
    return {
        "feed_id": feed_id,
        "window_returns": window,
        "n_prices": len(prices),
        "periods_per_year": periods_per_year,
        "realized_vol": vol,
        "realized_vol_bps": vol * 10_000.0,
    }
