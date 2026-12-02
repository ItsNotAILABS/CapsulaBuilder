"""Real-number tests for the quant package.

Every expectation below is hand-computed independently of the implementation
(the closed forms are written out in comments). Nothing here is a tautology:
prices, quotes, and fills are concrete, and the assertions check the math.
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from quant import basis, execution, funding, risk, volatility


# ---------------------------------------------------------------- funding ---

def test_funding_rate_clamps():
    # raw = 0.0008 + 0.0001 = 0.0009 -> clamped to +0.0005
    assert funding.funding_rate(0.0008, 0.0001, 0.0005) == pytest.approx(0.0005)
    # raw = -0.0008 -> clamped to -0.0005
    assert funding.funding_rate(-0.0008, 0.0, 0.0005) == pytest.approx(-0.0005)
    # inside the band it passes through untouched
    assert funding.funding_rate(0.0002, 0.0001, 0.0005) == pytest.approx(0.0003)


def test_funding_velocity_per_hour():
    # deltas: +0.0002, -0.0001 over 8h -> +0.000025/h, -0.0000125/h
    v = funding.funding_velocity([0.0001, 0.0003, 0.0002], 8.0)
    assert v == pytest.approx([0.000025, -0.0000125])


def test_funding_velocity_needs_history():
    with pytest.raises(ValueError):
        funding.funding_velocity([0.0001], 8.0)


def test_funding_flip():
    assert funding.funding_flip([0.0001, -0.0001]) is True
    assert funding.funding_flip([0.0001, 0.0002]) is False
    assert funding.funding_flip([-0.0002, -0.0001]) is False


def test_funding_describe():
    d = funding.describe(0.0008, [0.0001, 0.0003], 8.0, interest_rate=0.0001, cap=0.0005)
    assert d["funding_rate"] == pytest.approx(0.0005)          # clamped
    assert d["funding_rate_bps"] == pytest.approx(5.0)
    assert d["velocity_bps_per_hour"] == pytest.approx(0.25)   # +0.000025/h
    assert d["flipped"] is False


# ------------------------------------------------------------------ basis ---

def test_basis_bps():
    assert basis.basis_bps(102.0, 100.0) == pytest.approx(200.0)
    assert basis.basis_bps(99.0, 100.0) == pytest.approx(-100.0)
    assert basis.basis_bps(100.0, 100.0) == pytest.approx(0.0)


def test_premium_discount_labels():
    assert basis.premium_discount(102.0, 100.0)["side"] == "premium"
    assert basis.premium_discount(99.0, 100.0)["side"] == "discount"
    assert basis.premium_discount(100.0, 100.0)["side"] == "flat"


def test_persistent_premium():
    r = basis.persistent_premium([150.0, 180.0, 220.0], 100.0, 3)
    assert r["persistent"] is True and r["direction"] == "premium"
    r = basis.persistent_premium([150.0, 50.0, 220.0], 100.0, 3)
    assert r["persistent"] is False and r["direction"] == "none"
    r = basis.persistent_premium([-150.0, -180.0, -220.0], 100.0, 3)
    assert r["persistent"] is True and r["direction"] == "discount"


def test_persistent_premium_refuses_thin_series():
    with pytest.raises(ValueError):
        basis.persistent_premium([150.0, 180.0], 100.0, 3)


# -------------------------------------------------------------- execution ---

FILLS_BUY = [(101.0, 2.0), (102.0, 3.0)]  # vwap = 508/5 = 101.6, qty 5


def test_slippage_buy():
    # (101.6 - 100)/100 * 10000 = 160 bps adverse
    assert execution.slippage_bps(100.0, FILLS_BUY, "buy") == pytest.approx(160.0)


def test_slippage_sell():
    fills = [(99.0, 2.0), (98.0, 3.0)]  # vwap = 492/5 = 98.4
    # (100 - 98.4)/100 * 10000 = 160 bps adverse
    assert execution.slippage_bps(100.0, fills, "sell") == pytest.approx(160.0)


def test_slippage_can_be_favorable():
    fills = [(99.0, 5.0)]  # bought below arrival
    assert execution.slippage_bps(100.0, fills, "buy") == pytest.approx(-100.0)


def test_price_improvement():
    # quoted 101.5, filled 101.6 -> (101.5-101.6)/101.5*10000 = -9.8522 bps
    assert execution.price_improvement_bps(101.5, FILLS_BUY, "buy") == pytest.approx(-9.8522, abs=1e-3)


def test_fill_rate():
    assert execution.fill_rate(5.0, FILLS_BUY) == pytest.approx(1.0)
    assert execution.fill_rate(10.0, FILLS_BUY) == pytest.approx(0.5)


def test_all_in_cost():
    # 160 bps slippage + 5 bps fees
    assert execution.all_in_cost_bps(100.0, FILLS_BUY, "buy", fee_bps=5.0) == pytest.approx(165.0)


def test_empty_fills_raise_never_invented():
    with pytest.raises(ValueError):
        execution.slippage_bps(100.0, [], "buy")
    with pytest.raises(ValueError):
        execution.price_improvement_bps(100.0, [], "sell")


def test_execution_report():
    r = execution.execution_report(100.0, 101.5, 5.0, FILLS_BUY, "buy", fee_bps=5.0)
    assert r["vwap_fill"] == pytest.approx(101.6)
    assert r["slippage_bps"] == pytest.approx(160.0)
    assert r["all_in_cost_bps"] == pytest.approx(165.0)
    assert r["fill_rate"] == pytest.approx(1.0)


# -------------------------------------------------------------- volatility ---

def test_realized_vol_known_series():
    # prices 100 -> 110 -> 100: returns [+ln1.1, -ln1.1], mean 0
    # sample var = 2*ln(1.1)^2 / 1 ; vol = sqrt(var * 365)
    expected = math.sqrt(2 * math.log(1.1) ** 2) * math.sqrt(365)
    got = volatility.realized_vol([100.0, 110.0, 100.0], 365)
    assert got == pytest.approx(expected, rel=1e-9)
    assert got == pytest.approx(2.5751, abs=1e-3)


def test_realized_vol_matches_numpy_reference():
    # the MatDaemon-matmul variance path must agree with plain numpy
    prices = [100.0, 102.5, 101.0, 105.0, 103.0, 107.0]
    rets = np.log(np.array(prices[1:]) / np.array(prices[:-1]))
    expected = float(np.std(rets, ddof=1) * np.sqrt(365))
    assert volatility.realized_vol(prices, 365) == pytest.approx(expected, rel=1e-9)


def test_realized_vol_window():
    # every print +1%: identical returns -> zero vol, and only the window counts
    prices = [100.0, 101.0, 102.01, 103.0301]
    assert volatility.realized_vol(prices, 365, window=2) == pytest.approx(0.0, abs=1e-12)


def test_realized_vol_refuses_thin_history():
    with pytest.raises(ValueError):
        volatility.realized_vol([100.0, 101.0], 365, window=2)  # 1 return, need 2
    with pytest.raises(ValueError):
        volatility.realized_vol([100.0], 365)


def test_vol_mark_payload():
    m = volatility.vol_mark("MON/USDC", [100.0, 110.0, 100.0], window=2, periods_per_year=365)
    assert m["feed_id"] == "MON/USDC"
    assert m["n_prices"] == 3
    assert m["realized_vol_bps"] == pytest.approx(25751.0, abs=1.0)


# ------------------------------------------------------------------- risk ---

QTY = [10.0, -5.0]
PRX = [100.0, 200.0]  # notionals 1000 + 1000 = 2000


def test_notional_uses_absolute_values():
    assert risk.notional(QTY, PRX) == pytest.approx(2000.0)


def test_leverage_bps():
    assert risk.leverage_bps(2000.0, 1000.0) == pytest.approx(20000.0)  # 2x
    with pytest.raises(ValueError):
        risk.leverage_bps(2000.0, 0.0)


def test_concentration():
    c = risk.concentration(QTY, PRX)
    assert c["top1_share"] == pytest.approx(0.5)
    assert c["hhi"] == pytest.approx(0.5)  # 0.25 + 0.25
    assert c["n_positions"] == 2


def test_drawdown():
    assert risk.drawdown_from_peak([1000.0, 1200.0, 900.0]) == pytest.approx(0.25)
    assert risk.drawdown_from_peak([1000.0, 1200.0, 1300.0]) == pytest.approx(0.0)


def test_policy_kernel_fields():
    # the exact fields a THESIS Action needs for evaluation
    assert risk.protocol_exposure_bps(1500.0, 2000.0) == pytest.approx(7500.0)
    assert risk.liquid_reserve_bps(800.0, 2000.0) == pytest.approx(4000.0)


def test_risk_report():
    r = risk.risk_report(QTY, PRX, equity=1000.0,
                         equity_series=[1000.0, 1200.0, 900.0],
                         protocol_notional=1500.0, liquid_value=800.0)
    assert r["total_notional"] == pytest.approx(2000.0)
    assert r["resulting_leverage_bps"] == pytest.approx(20000.0)
    assert r["resulting_protocol_exposure_bps"] == pytest.approx(7500.0)
    assert r["resulting_liquid_reserve_bps"] == pytest.approx(4000.0)
    assert r["drawdown_bps"] == pytest.approx(2500.0)
