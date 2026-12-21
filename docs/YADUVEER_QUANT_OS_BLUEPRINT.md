# YADUVEER QUANT OS — Verified Architecture & Execution Blueprint

> **Status:** Locked Architecture · Single Repo (`crypto-intel`) · **PAPER DEFAULT / LIVE LOCKED**
> **Disclaimer:** The `₹1,000 → $1,000,000` (100-trade) target is an **experimental research benchmark**, never a guaranteed return. Past/paper performance does not guarantee live trading results. Never enable live trading without audited risk limits, Trade-Only API keys, and thorough out-of-sample testing.

---

## 1. Locked Decisions & Verified Machine Reality

| Dimension | Locked Choice / Verified Measurement |
|---|---|
| **Repository** | Single repo: `crypto-intel` (no separate repo) |
| **Desktop Shell** | **PyWebView** (`1440×900`, title `YADUVEER QUANT OS`, browser fallback if `pywebview` missing) |
| **Default LLM Provider** | **NVIDIA NIM** (`https://integrate.api.nvidia.com/v1`, model `meta/llama-3.3-70b-instruct`) — key loaded ONLY from OS Keyring Vault or `NVIDIA_API_KEY` env |
| **Primary Exchange Adapter** | **`delta_exchange`** (Delta Exchange India `https://api.india.delta.exchange`, HMAC-SHA256 Unix-sec clock-synced, adapted cleanly from `ai-crypto-arena-bot/engine/adapters/delta_exchange.py`) |
| **Host RAM** | **`5.83 GB`** (`6,108,668 KB` total visible; ~`5,965 MB`) → OS `RAM_BUDGET_MB = 2048` leaving OS + WebView2 headroom |
| **Runtimes** | `Python 3.14.5`, `Node v24.15.0`, **NO Rust/Cargo** (hence PyWebView over Tauri source builds) |
| **Pre-installed Python Deps** | `keyring`, `cryptography`, `duckdb`, `pyarrow`, `yaml`, `aiohttp`, `requests`, `httpx`, `fastapi`, `uvicorn`, `pydantic`, `numpy`, `pandas`, `pytest` (`pywebview` installed via `backend/requirements-desktop.txt` / `Launch_Yaduveer_Quant_OS.bat`) |
| **Secret Storage** | OS Keyring (`service="yaduveer_quant_os"`) with Fernet-encrypted `backend/.vault.enc` fallback (gitignored — NEVER commit) |
| **Persistence** | SQLite WAL (`backend/quant_os.db`) + append-only JSONL (`backend/os_events.jsonl`) |

---

## 2. Python-Verified Math, Liquidation Buffer & Ratchet Table

### 2.1 Challenge Benchmark (`₹1,000 → $1,000,000` in 100 Trades)
Verified via Python (`usd_inr = 90.0`):
- **Seed USD:** `1000 / 90 = $11.1111`
- **Target Multiple:** `1,000,000 / 11.1111 = 90,000.00×`
- **Required Avg Geometric Return / Trade (100 trades):** `(90000)^(1/100) - 1 = +12.08% / trade`

### 2.2 EV & Profit Factor by Win Rate (2.5% SL, 2.5:1 Gross R:R, 0.20% Round-Trip Cost)
`net_win_R = (0.0625 - 0.0020) / (0.025 + 0.0020) = 2.241 R` · `loss_R = -1.000 R`

| Win Rate | Net Win R | Expected Value (EV / trade) | Profit Factor |
|---:|---:|---:|---:|
| `40%` | `2.241 R` | `+0.296 R` | `1.49` |
| `50%` | `2.241 R` | `+0.620 R` | `2.24` |
| `65%` | `2.241 R` | `+1.106 R` | `4.16` |
| `75%` | `2.241 R` | `+1.431 R` | `6.72` |
| `80%` | `2.241 R` | `+1.593 R` | `8.96` |

### 2.3 Hard Liquidation Buffer Guard (`|entry - est_liq| >= 2.5 × |entry - sl|`)
Estimated isolated liquidation distance: `liq_dist_pct = (1 / L) - mmr` (`mmr = 0.5%` up to `50x`, `1.0%` above `50x`).

| Leverage | Assumed MMR | Est. Liq Distance | Max Safe SL (`÷ 2.5`) |
|---:|---:|---:|---:|
| `10×` | `0.5%` | `9.50%` | `3.80%` |
| `20×` | `0.5%` | `4.50%` | `1.80%` |
| `25×` | `0.5%` | `3.50%` | `1.40%` |
| `35×` | `0.5%` | `2.36%` | `0.94%` |
| `50×` | `0.5%` | `1.50%` | `0.60%` |
| `75×` | `1.0%` | `0.33%` | `0.13%` |

> `risk_ratchet.py` **automatically steps leverage down** when the SL distance exceeds `max_safe_sl`, and **hard rejects** any order that cannot satisfy the `2.5×` buffer or preset `min_net_rr`. The LLM **cannot bypass** Layer-1 risk gates.

### 2.4 Compounding Step-Down Ratchet & Profit-Lock Vault
Stage index & locked vault are **monotonic** (they only tighten/ratchet upward as peak equity grows):

| Stage | Equity Multiple | `aggressive_paper` Risk % | `balanced` Risk % | `safe_live` Risk % | Profit-Lock Vault (% of Gains > Seed) | Stage Lev Cap |
|---:|---|---:|---:|---:|---:|---:|
| `0` | `1× – 2×` (`Seed`) | `18.0%` | `5.0%` | `2.00%` | `0%` | `75×` |
| `1` | `2× – 5×` (`Escape`) | `12.0%` | `4.0%` | `1.75%` | `25%` | `50×` |
| `2` | `5× – 20×` (`Scale`) | `8.0%` | `3.0%` | `1.50%` | `40%` | `35×` |
| `3` | `20× – 100×` (`Expand`) | `5.0%` | `2.0%` | `1.00%` | `50%` | `20×` |
| `4` | `100×+` (`Fortress`) | `2.5%` | `1.0%` | `0.50%` | `60%` | `10×` |

Preset leverage hard caps: `safe_live = 25×`, `balanced = 50×`, `aggressive_paper = 75×`.

---

## 3. Top-15 Perpetuals Universe (Delta India Mapped)

| # | Canonical Pair | Delta India Symbol | Known Product ID |
|---:|---|---|---:|
| 1 | `BTCUSDT` | `BTCUSD` | `27` |
| 2 | `ETHUSDT` | `ETHUSD` | `3136` |
| 3 | `SOLUSDT` | `SOLUSD` | `14823` |
| 4 | `XRPUSDT` | `XRPUSD` | `14969` |
| 5 | `BNBUSDT` | `BNBUSD` | `15042` |
| 6 | `DOGEUSDT` | `DOGEUSD` | `14745` |
| 7 | `SUIUSDT` | `SUIUSD` | Live-resolved |
| 8 | `AVAXUSDT` | `AVAXUSD` | Live-resolved |
| 9 | `LINKUSDT` | `LINKUSD` | `15041` |
| 10 | `ADAUSDT` | `ADAUSD` | Live-resolved |
| 11 | `ARBUSDT` | `ARBUSD` | Live-resolved |
| 12 | `OPUSDT` | `OPUSD` | Live-resolved |
| 13 | `NEARUSDT` | `NEARUSD` | Live-resolved |
| 14 | `LTCUSDT` | `LTCUSD` | `15040` |
| 15 | `APTUSDT` | `APTUSD` | Live-resolved |

---

## 4. The 12 Quant OS Engines

1. **Event Bus (`os_core/event_bus.py`)** — Thread-safe ring buffer with monotonic `seq`, `dropped`, rolling 60s `eps`.
2. **OS Keyring Vault (`os_core/vault.py`)** — OS Keyring + Fernet encrypted file fallback; masked status only.
3. **Multi-Provider LLM Router (`os_core/llm_router.py`)** — NVIDIA NIM default, OpenCode/OpenRouter, Gemini, Ollama, Custom; daily token budget.
4. **Delta Exchange India Adapter (`os_core/delta_adapter.py`)** — Clock-synced HMAC-SHA256, BasisTracker, 60s product cache, read-only default.
5. **Deterministic Risk Ratchet (`os_core/risk_ratchet.py`)** — SL-first sizing, `25x/50x/75x` cap, `2.5×` Liq Buffer, Step-Down Ratchet, Profit-Lock Vault, Kill-Switch flag.
6. **WAL Audit Ledger (`os_core/ledger.py`)** — Thread-safe SQLite WAL + append-only JSONL for trades, council decisions, snapshots, events.
7. **Top-15 Scanner (`os_brain/top15_scanner.py`)** — Batch ticker + funding + spread + regime signal scoring.
8. **ICT & Profile Engine (`os_brain/ict_engine.py`)** — Pure Python/NumPy BOS, CHoCH, FVG, Order Blocks, Liquidity Sweeps, Killzones, VP (`POC/VAH/VAL`), TPO.
9. **Free Liquidation Cluster Engine (`os_brain/liq_clusters.py`)** — No-Coinglass `10x–100x` CEX OI model + Hyperliquid public perp meta/context hook.
10. **AI Brain Council (`os_brain/council.py`)** — Stage 0 pre-screen → Stage 1 Specialists → Stage 2 Bull vs Bear → Stage 3 Proposal → Stage 4 Devil's Advocate VETO → Stage 5 Reflector.
11. **Autonomous Autopilot (`os_brain/autopilot.py`)** — Continuous PAPER loop (`₹1,000` seed, 100-trade tracker, WR band, PF, Max DD, equity curve).
12. **Multi-Strategy Trading Arena (`os_brain/arena.py`)** — 6 equal-seed competing paper personas ranked on identical live feeds.

---

## 5. OSS License Matrix

| Repo / Tool | License | Risk / Fit Classification | Notes |
|---|---|---|---|
| `ccxt/ccxt` | `MIT` | **SAFE (Permissive)** | Merged free WS streaming (CCXT Pro) |
| `hyperliquid-dex/hyperliquid-python-sdk` | `MIT` | **SAFE (Permissive)** | Official REST/WS/EIP-712 SDK |
| `hummingbot/hummingbot` | `Apache-2.0` | **SAFE (Permissive)** | Arb & market-making reference |
| `TauricResearch/TradingAgents` | `Apache-2.0` | **SAFE (Permissive)** | Multi-agent council inspiration |
| `pydantic/pydantic-ai` | `MIT` | **SAFE (Permissive)** | Typed async agent upgrades |
| `langchain-ai/langgraph` | `MIT` | **SAFE (Permissive)** | Cyclic graphs / approval gates |
| `r0x0r/pywebview` | `BSD-3-Clause` | **SAFE (Permissive)** | Locked desktop shell |
| `anomalyco/opencode` | `MIT` | **SAFE (Companion)** | External coding agent |
| `openclaw/openclaw` | `MIT` | **SAFE (Companion)** | Multi-channel gateway |
| `NousResearch/hermes-agent` | `MIT + 3rd-Party Clause` | **CAUTION** | Do not reuse Nous Google OAuth Client ID |
| `nautechsystems/nautilus_trader` | `LGPL-3.0` | **CAUTION (LGPL)** | OK to link; keep LGPL core open if redistributing |
| `freqtrade/freqtrade` | `GPL-3.0` | **COPYLEFT WARNING** | Study concepts only — do NOT bundle into closed app |
| `flowdepth` / `edgedepth` (AGPL/GPL tools) | `GPL / AGPL` | **COPYLEFT WARNING** | Never bundle into proprietary/distributed builds |
| Commons Clause / Source-Available repos | `Non-OSS` | **RESTRICTED** | Do not redistribute or commercialize |

---

## 6. 3 Dev-Time Reverse-Engineering Companion Repos

> **Authorized-Use Guardrail:** Use these strictly on **public, non-authenticated endpoints or systems you own/have explicit authorization to inspect**. Respect site ToS and rate limits. Never commit captured HAR files, cookies, bearer tokens, or CSRF tokens. Never bypass CAPTCHAs or access controls.

| Repo | License | Dev-Time Role | Fit for YADUVEER QUANT OS |
|---|---|---|---|
| `kalil0321/reverse-api-engineer` | `MIT` | CLI/Skill (`Python`, OpenCode/Hermes/Ollama ready) | Build typed Python clients for public macro/options/flow sites without official APIs (skip for exchanges where CCXT/Delta/HL SDKs exist). |
| `morluto/rea` | `MIT` | External MCP analyzer server | Deep research, HAR inspection, JS/Electron/release audit (use WSL2 for Linux-only EVM analyzers). |
| `storytold/craft-anything` | `MIT OR Apache-2.0` | Standalone Windows portable companion | Export OpenAPI from recordings (`web_openapi_export`), offline mock stand-ins (`web_standin_*`), viewport UI parity checks (`Clean Room` default). |

---

## 7. Phase 00–14 Roadmap

| Phase | Milestone | Status |
|---|---|---|
| **00** | Repo audit, 5.83GB RAM reality check, license matrix, RE companion scout | Verified |
| **01** | `os_core` foundation (`config`, `event_bus`, `vault`, `ledger`) | Implemented |
| **02** | `llm_router` (NVIDIA NIM default + budget) & `delta_adapter` (India v2) | Implemented |
| **03** | Deterministic `risk_ratchet` (`2.5×` Liq Buffer, Step-Down Ratchet, Profit-Lock Vault, Kill-Switch) | Implemented |
| **04** | `/api/os/*` router mounted cleanly on `backend/mock_server.py` | Implemented |
| **05** | `desktop/launch_os.py` (PyWebView `1440×900`) & `Launch_Yaduveer_Quant_OS.bat` | Implemented |
| **06** | `os_brain` Top-15 Scanner + Pure-Python ICT/VP/TPO Engine | Parallel (`os-brain`) |
| **07** | Free No-Coinglass Liquidation Cluster Engine (CEX OI + Hyperliquid hook) | Parallel (`os-brain`) |
| **08** | Unified AI Brain Council (Stages 0–5 + Devil's Advocate VETO) | Parallel (`os-brain`) |
| **09** | Paper Autopilot (`₹1,000` seed, 100-trade tracker) & 6-Bot Trading Arena | Parallel (`os-brain`) |
| **10** | `YADUVEER QUANT OS` Desktop Command Center UI (`/dashboard/os`) | Parallel (`os-ui`) |
| **11** | Offline `pytest` verification (`test_quant_os.py` + `tsc --noEmit`) | Next |
| **12** | Live paper soak testing (7+ days, slippage/fee/basis calibration) | Planned |
| **13** | Read-only Delta India testnet verification & Trade-Only key onboarding | Planned |
| **14** | Gated micro-live unlock (explicit user confirmation, `safe_live` preset only) | Future |
