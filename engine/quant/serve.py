"""FastAPI service exposing the quant package over HTTP.

Run (from the engine/ directory, with the itsnotai venv):

    ~/workspace/venvs/itsnotai/bin/python -m uvicorn quant.serve:app \\
        --host 127.0.0.1 --port 8091

Contract:
- Every request carries an explicit `mode`: "live" or "paper". There is no
  default — the caller must state the provenance of its inputs.
- Every response echoes that mode in `label`. The math is identical either
  way; the label is a contract with the caller, not a measurement.
- This service computes from caller-supplied inputs only. It fetches no
  market data, holds no keys, and executes no trades.
"""

from __future__ import annotations

from typing import Dict, List, Literal, Optional, Tuple

try:
    from fastapi import FastAPI, HTTPException
    from pydantic import BaseModel, Field
    _HAS_FASTAPI = True
except Exception:  # pragma: no cover
    _HAS_FASTAPI = False

from . import basis as _basis
from . import execution as _execution
from . import funding as _funding
from . import risk as _risk
from . import volatility as _vol

Mode = Literal["live", "paper"]
SERVICE_PORT = 8091
COMPUTED_BY = "matdaemon-quant"
NO_FETCH_NOTE = (
    "Computed from caller-supplied inputs only. This service fetches no "
    "market data, holds no keys, and executes no trades."
)


def _labeled(mode: Mode, payload: Dict[str, object]) -> Dict[str, object]:
    return {
        "data": payload,
        "label": {"mode": mode, "computed_by": COMPUTED_BY, "note": NO_FETCH_NOTE},
    }


if _HAS_FASTAPI:
    app = FastAPI(title="matdaemon-quant", version="0.1.0")

    class ModeBody(BaseModel):
        mode: Mode = Field(description="'live' inputs from a real venue/account, 'paper' otherwise")

    class FundingRateBody(ModeBody):
        premium_index: float
        interest_rate: float = 0.0
        cap: float = 0.0005

    class FundingVelocityBody(ModeBody):
        rates: List[float]
        interval_hours: float

    class FundingDescribeBody(FundingVelocityBody):
        premium_index: float
        interest_rate: float = 0.0
        cap: float = 0.0005

    class BasisBody(ModeBody):
        mark: float
        index: float

    class PersistentBody(ModeBody):
        basis_series_bps: List[float]
        threshold_bps: float
        min_intervals: int

    class ExecutionBody(ModeBody):
        arrival_price: float
        quoted_price: float
        requested_qty: float
        fills: List[Tuple[float, float]]
        side: Literal["buy", "sell"]
        fee_bps: float = 0.0

    class VolBody(ModeBody):
        feed_id: str
        prices: List[float]
        window: int
        periods_per_year: float

    class RiskBody(ModeBody):
        quantities: List[float]
        prices: List[float]
        equity: float
        equity_series: List[float]
        protocol_notional: float = 0.0
        liquid_value: float = 0.0

    def _guard(fn, *args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    @app.get("/health")
    def health():
        return _labeled("live", {
            "service": "matdaemon-quant",
            "version": "0.1.0",
            "port": SERVICE_PORT,
            "modules": ["funding", "basis", "execution", "volatility", "risk"],
            "matdaemon": _matdaemon_status(),
        })

    @app.post("/v1/funding/rate")
    def funding_rate(b: FundingRateBody):
        return _labeled(b.mode, {
            "funding_rate": _guard(_funding.funding_rate, b.premium_index, b.interest_rate, b.cap),
        })

    @app.post("/v1/funding/velocity")
    def funding_velocity(b: FundingVelocityBody):
        return _labeled(b.mode, {
            "velocity_per_hour": _guard(_funding.funding_velocity, b.rates, b.interval_hours),
        })

    @app.post("/v1/funding/describe")
    def funding_describe(b: FundingDescribeBody):
        return _labeled(b.mode, _guard(
            _funding.describe, b.premium_index, b.rates, b.interval_hours,
            b.interest_rate, b.cap))

    @app.post("/v1/basis")
    def basis(b: BasisBody):
        return _labeled(b.mode, _guard(_basis.premium_discount, b.mark, b.index))

    @app.post("/v1/basis/persistent")
    def basis_persistent(b: PersistentBody):
        return _labeled(b.mode, _guard(
            _basis.persistent_premium, b.basis_series_bps, b.threshold_bps, b.min_intervals))

    @app.post("/v1/execution/report")
    def execution_report(b: ExecutionBody):
        return _labeled(b.mode, _guard(
            _execution.execution_report, b.arrival_price, b.quoted_price,
            b.requested_qty, [tuple(f) for f in b.fills], b.side, b.fee_bps))

    @app.post("/v1/volatility/trailing")
    def volatility_trailing(b: VolBody):
        return _labeled(b.mode, _guard(
            _vol.vol_mark, b.feed_id, b.prices, b.window, b.periods_per_year))

    @app.post("/v1/risk/report")
    def risk_report(b: RiskBody):
        return _labeled(b.mode, _guard(
            _risk.risk_report, b.quantities, b.prices, b.equity,
            b.equity_series, b.protocol_notional, b.liquid_value))
else:  # pragma: no cover
    app = None  # type: ignore[assignment]


def _matdaemon_status() -> Dict[str, object]:
    try:
        import matdaemon as md  # noqa: F401
        import numpy as np
        return {"available": True, "numpy": np.__version__}
    except Exception as exc:
        return {"available": False, "error": str(exc)}


if __name__ == "__main__":  # pragma: no cover
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=SERVICE_PORT)
