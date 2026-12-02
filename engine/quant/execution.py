"""Honest execution accounting.

Execution quality in bps is the only number that compares across venues:

- slippage vs arrival: what the market moved (or cost you) between the
  decision and the fills. Positive = adverse.
- price improvement vs quote: what you got versus what you were shown.
  Positive = better than quoted.
- fill rate: filled / requested.
- all-in cost: adverse slippage + explicit fees, in bps.

Every function takes real quote/fill inputs. An empty fill list raises —
there is no such thing as a computed slippage on fills that never happened.
Fills are (price, quantity) tuples as reported by the venue or wallet.
"""

from __future__ import annotations

from typing import Dict, List, Literal, Tuple

Side = Literal["buy", "sell"]
Fill = Tuple[float, float]


def _vwap(fills: List[Fill]) -> Tuple[float, float]:
    """Volume-weighted average price and total filled quantity.

    Raises:
        ValueError: on an empty fill list — slippage on zero fills is fiction.
    """
    if not fills:
        raise ValueError("no fills provided: execution metrics require real fills")
    notional = 0.0
    qty = 0.0
    for price, q in fills:
        if price <= 0 or q <= 0:
            raise ValueError("fills must have positive price and quantity")
        notional += price * q
        qty += q
    return notional / qty, qty


def slippage_bps(arrival_price: float, fills: List[Fill], side: Side) -> float:
    """Adverse movement between decision (arrival) and fills, in bps.

    Positive = the market moved against the order (or the fills were bad).
    Negative = favorable (price improved after the decision).
    """
    if arrival_price <= 0:
        raise ValueError("arrival_price must be positive")
    avg, _ = _vwap(fills)
    if side == "buy":
        return (avg - arrival_price) / arrival_price * 10_000.0
    if side == "sell":
        return (arrival_price - avg) / arrival_price * 10_000.0
    raise ValueError("side must be 'buy' or 'sell'")


def price_improvement_bps(quoted_price: float, fills: List[Fill], side: Side) -> float:
    """What the fills beat (or missed) the pre-trade quote by, in bps.

    Positive = better than quoted. Negative = worse than quoted.
    """
    if quoted_price <= 0:
        raise ValueError("quoted_price must be positive")
    avg, _ = _vwap(fills)
    if side == "buy":
        return (quoted_price - avg) / quoted_price * 10_000.0
    if side == "sell":
        return (avg - quoted_price) / quoted_price * 10_000.0
    raise ValueError("side must be 'buy' or 'sell'")


def fill_rate(requested_qty: float, fills: List[Fill]) -> float:
    """Filled quantity / requested quantity, in [0, 1]."""
    if requested_qty <= 0:
        raise ValueError("requested_qty must be positive")
    _, qty = _vwap(fills)
    return min(qty / requested_qty, 1.0)


def all_in_cost_bps(arrival_price: float, fills: List[Fill], side: Side,
                    fee_bps: float = 0.0) -> float:
    """Adverse slippage plus explicit fees, in bps.

    This is the number that compares across venues. Fees are caller-supplied
    (venue fee schedule applied to the real fills); this module never guesses.
    """
    if fee_bps < 0:
        raise ValueError("fee_bps must be non-negative")
    return slippage_bps(arrival_price, fills, side) + fee_bps


def execution_report(arrival_price: float, quoted_price: float, requested_qty: float,
                     fills: List[Fill], side: Side, fee_bps: float = 0.0) -> Dict[str, object]:
    """Full execution report from one order's real lifecycle."""
    avg, filled = _vwap(fills)
    return {
        "side": side,
        "arrival_price": arrival_price,
        "quoted_price": quoted_price,
        "vwap_fill": avg,
        "requested_qty": requested_qty,
        "filled_qty": filled,
        "fill_rate": fill_rate(requested_qty, fills),
        "slippage_bps": slippage_bps(arrival_price, fills, side),
        "price_improvement_bps": price_improvement_bps(quoted_price, fills, side),
        "fee_bps": fee_bps,
        "all_in_cost_bps": all_in_cost_bps(arrival_price, fills, side, fee_bps),
    }
