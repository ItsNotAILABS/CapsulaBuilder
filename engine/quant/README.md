# matdaemon-quant — the quantitative compute plane for the Monad lane

Every number the trading lane shows — funding, basis, execution quality,
volatility, risk — is computed here, on MatDaemon-backed code. Nothing is
hardcoded. Nothing is fetched. Nothing is invented.

## The rule

This package **computes from caller-supplied inputs only**. It fetches no
market data, holds no keys, and executes no trades. Functions that would
need data they were not given raise `ValueError` instead of returning a
number (empty fills, thin volatility history, short basis series). The
service turns those into HTTP 422.

## Layout

```
engine/quant/
├── __init__.py      package doc + module map
├── funding.py       funding_rate = clamp(premium_index + interest, ±cap);
│                    funding_velocity (points/hour); flip detection
├── basis.py         basis_bps, premium/discount labels, persistent-premium detection
├── execution.py     slippage vs arrival, price improvement vs quote,
│                    fill rate, all-in cost — all from real fills; empty fills raise
├── volatility.py    trailing realized vol per feed (VolMark-style anchor);
│                    variance via MatDaemon matmul; thin history raises
├── risk.py          notional (via MatDaemon matmul), leverage, concentration
│                    (top-1 share, HHI), drawdown from peak, protocol exposure,
│                    liquid reserve — shaped for THESIS Action fields
├── serve.py         FastAPI service (port 8091)
└── README.md        this file

engine/tests/test_quant.py   28 real-number pytest tests
```

## Why this wiring

MatDaemon already ships an HTTP API (`matdaemon serve`) and an MCP server,
but both are generic matrix-compute surfaces — they know nothing about
trading. Extending them would couple the generic compute plane to this
lane's domain. The thinner path:

1. **In-process import** — `thesis_forge` (already Python, already FastAPI)
   imports `quant.funding`, `quant.risk`, etc. directly. Zero new services,
   zero new ports for the governed-agent loop.
2. **HTTP service** (`quant/serve.py`) — for cross-process consumers (the
   web desk, THESIS Agent Desktop, external agents). Same functions, same
   math, JSON over HTTP.

The matrix operations that genuinely are matrix operations (realized-variance
outer product, portfolio notional aggregation) run through
`matdaemon.matmul(..., backend="numpy")` — verified in
`test_realized_vol_matches_numpy_reference`, where the MatDaemon path must
agree with plain numpy to 1e-9.

## Run

From `engine/`, with the itsnotai venv (Python 3.12, MatDaemon installed):

```bash
# tests
~/workspace/venvs/itsnotai/bin/python -m pytest tests/test_quant.py -q

# service (port 8091 — clear of 8080/8081/8082/8084/8787/8790 and MatDaemon's 8000)
~/workspace/venvs/itsnotai/bin/python -m uvicorn quant.serve:app --host 127.0.0.1 --port 8091
```

## API (all POST bodies require explicit `"mode": "live" | "paper"`)

| Endpoint | Computes |
|---|---|
| `GET /health` | service + MatDaemon availability |
| `POST /v1/funding/rate` | clamped funding rate |
| `POST /v1/funding/velocity` | per-interval funding velocity |
| `POST /v1/funding/describe` | rate + velocity + flip in one dict |
| `POST /v1/basis` | basis bps + premium/discount side |
| `POST /v1/basis/persistent` | persistent-premium detection |
| `POST /v1/execution/report` | slippage, improvement, fill rate, all-in cost |
| `POST /v1/volatility/trailing` | VolMark-style trailing realized vol |
| `POST /v1/risk/report` | leverage / protocol exposure / liquid reserve / concentration / drawdown |

Every response carries `label: {mode, computed_by: "matdaemon-quant", note}`.
`mode` is a contract with the caller about input provenance — the math does
not know the difference, so the label must be set honestly upstream.

## Serving the governed-agent loop (angle 1)

`quant.risk.risk_report()` returns `resulting_leverage_bps`,
`resulting_protocol_exposure_bps`, and `resulting_liquid_reserve_bps` — the
exact fields a THESIS `Action` carries into `policy.evaluate()`. The JEV
desk's `_action()` currently hardcodes these; replacing the constants with
`risk_report()` over the real positions + `execution.slippage_bps()` over
the real quote turns the propose → REJECT-or-sign cycle from a sketch into
a loop that decides on measured numbers.

## Serving the funding terminal (angle 2)

`funding.describe()` over a venue's published funding history plus
`basis.persistent_premium()` over live mark/index prints is the
funding-velocity signal layer: rate, velocity in bps/hour, flip events, and
persistent premium/discount direction. The atomic executor still needs a
venue integration; this package is the intelligence underneath it.

## What's still missing (honest)

- **No live data in.** Every input (marks, funding prints, fills, equity) is
  caller-supplied. A venue feed adapter (Perpl/Kuru or whoever verifies
  first) has to exist before any number here is "live" in more than name.
- **No wallet/position source.** `risk_report` needs real positions and
  equity — today that's a manual feed from the owner wallet, not a reader.
- **JEV wiring not done.** `_action()` still hardcodes its numbers; the
  swap to `quant.*` calls is designed (field names match) but not written.
- **VolMark is computed, not posted.** `vol_mark()` produces the anchor
  value; no keeper posts it on-chain yet.
- **Single-process math.** Fine for a desk; a real-time funding monitor
  across venues will want the service behind a proper deployment, not a
  dev uvicorn.
