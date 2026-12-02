"""MatDaemon-backed quantitative compute plane for the Monad trading lane.

Every number this package produces is computed from caller-supplied inputs.
Nothing here fetches market data, invents fills, or executes trades.
The `mode` label ("live" | "paper") on service responses states the
provenance the caller claimed — the math does not know the difference,
so the label is a contract with the caller, not a measurement.

Modules:
    funding     Funding-rate computation + funding velocity.
    basis       Mark-vs-index basis, premium/discount, persistence.
    execution   Honest execution accounting (slippage, improvement, fill rate, all-in cost).
    volatility  Trailing realized volatility per feed (VolMark-style anchor).
    risk        Position/exposure math for the policy kernel.
    serve       FastAPI service exposing the above over HTTP.
"""

from __future__ import annotations

__all__ = ["funding", "basis", "execution", "volatility", "risk"]
