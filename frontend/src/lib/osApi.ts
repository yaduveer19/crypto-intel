import { fetchJSON } from '@/lib/api'

// ─── Core OS Status & Universe ───────────────────────────────────────────────

export interface EventBusTelemetry {
  seq?: number
  dropped?: number
  eps?: number
  buffer_size?: number
}

export interface OsRiskState {
  preset?: 'safe_live' | 'balanced' | 'aggressive_paper' | string
  killed?: boolean
  kill_switch_active?: boolean
  trading_halted?: boolean
  halt_reason?: string | null
  kill_reason?: string | null
  equity_inr?: number | null
  equity_usd?: number | null
  vault_locked_inr?: number | null
  vault_locked_usd?: number | null
  locked_vault_inr?: number | null
  locked_vault_usd?: number | null
  peak_equity_usd?: number | null
  peak_equity_inr?: number | null
  drawdown_pct?: number | null
  daily_dd_pct?: number | null
  risk_pct?: number | null
  stage_risk_pct?: number | null
  stage_idx?: number | null
  stage_label?: string | null
  max_leverage?: number | null
  max_leverage_cap?: number | null
  min_liq_buffer_mult?: number | null
  min_liq_buffer_multiple?: number | null
  min_net_rr?: number | null
  ratchet_stage?: string | number | null
  consecutive_losses?: number | null
  trades_count?: number | null
  [key: string]: any
}

export interface OsStatusResponse {
  name?: string
  version?: string
  mode?: 'paper' | 'live_locked' | string
  desktop_shell?: string
  default_llm_provider?: string
  ram_budget_mb?: number | null
  top15_count?: number | null
  event_bus?: EventBusTelemetry
  risk_state?: OsRiskState
  autopilot_running?: boolean
  llm_status?: {
    active_provider?: string
    configured?: boolean
    model?: string
    base_url?: string
    tokens_used_today?: number
    daily_token_budget?: number
    [key: string]: any
  } | string
  delta_configured?: boolean
  timestamp?: number | string
  [key: string]: any
}

export interface OsTop15Universe {
  symbols: string[]
  delta_map?: Record<string, string>
}

export interface OsTop15Ticker {
  symbol: string
  coin?: string
  price?: number | null
  change_24h_pct?: number | null
  volume_24h_usd?: number | null
  funding_pct?: number | null
  spread_bps?: number | null
  range_pct?: number | null
  signal_score?: number | null
  bias?: string | null
  regime_hint?: string | null
  source?: string | null
  delta_symbol?: string | null
}

export interface OsTop15SnapshotResponse {
  ts?: number | string
  source?: string
  count?: number
  symbols?: OsTop15Ticker[]
  items?: OsTop15Ticker[]
  pairs?: OsTop15Ticker[]
  [key: string]: any
}

// ─── ICT & Liquidation Lab ───────────────────────────────────────────────────

export interface OsFvgItem {
  type?: 'bullish' | 'bearish' | string
  direction?: 'bullish' | 'bearish' | string
  top?: number | null
  bottom?: number | null
  low?: number | null
  high?: number | null
  mid?: number | null
  filled?: boolean
  time?: number | string | null
  index?: number | null
  size_pct?: number | null
  [key: string]: any
}

export interface OsOrderBlockItem {
  type?: 'bullish' | 'bearish' | string
  direction?: 'bullish' | 'bearish' | string
  top?: number | null
  bottom?: number | null
  high?: number | null
  low?: number | null
  price?: number | null
  mitigated?: boolean
  strength?: number | null
  time?: number | string | null
  [key: string]: any
}

export interface OsLiquiditySweepItem {
  type?: string
  side?: string
  level?: number | null
  price?: number | null
  label?: string
  time?: number | string | null
  [key: string]: any
}

export interface OsIctStructureResponse {
  symbol: string
  timeframe?: string
  ts?: number | string
  price?: number | null
  mid_price?: number | null
  bos?: string | { direction?: string; type?: string; level?: number | null; [key: string]: any } | null
  bos_level?: number | null
  choch?: string | { direction?: string; type?: string; level?: number | null; [key: string]: any } | null
  choch_level?: number | null
  fvgs?: OsFvgItem[]
  order_blocks?: OsOrderBlockItem[]
  liquidity_sweeps?: OsLiquiditySweepItem[]
  killzone?: string | { name?: string; active?: boolean; session?: string; [key: string]: any } | null
  volume_profile?: {
    poc?: number | null
    vah?: number | null
    val?: number | null
    bins?: Array<{ price?: number; volume?: number; pct?: number }>
    top_bins?: Array<{ price?: number; volume?: number; pct?: number }>
    [key: string]: any
  } | null
  tpo_summary?: {
    opening_range_high?: number | null
    opening_range_low?: number | null
    ib_high?: number | null
    ib_low?: number | null
    skew?: string | number | null
    poc?: number | null
    profile_shape?: string | null
    [key: string]: any
  } | null
  structure_bias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | string
  data_label?: string
  [key: string]: any
}

export interface OsLiqClusterLevel {
  price: number
  usd: number
  leverage_tier?: number | string
  dist_pct?: number | null
  source?: string
}

export interface OsLiqClustersResponse {
  symbol: string
  ts?: number | string
  mid_price?: number | null
  source_label?: string
  long_clusters?: OsLiqClusterLevel[]
  short_clusters?: OsLiqClusterLevel[]
  nearest_long_magnet?: OsLiqClusterLevel | number | null
  nearest_short_magnet?: OsLiqClusterLevel | number | null
  total_long_cluster_usd?: number | null
  total_short_cluster_usd?: number | null
  recent_liquidations?: Array<Record<string, any>>
  disclaimer?: string
  [key: string]: any
}

// ─── AI Brain Council & Event Bus ────────────────────────────────────────────

export interface OsBrainSpecialist {
  name?: string
  role?: string
  bias?: string
  stance?: string
  summary?: string
  score?: number
  confidence?: number
  key_metrics?: Record<string, any>
}

export interface OsBrainCycleStages {
  stage0_prescreen?: Record<string, any>
  stage1_specialists?: OsBrainSpecialist[]
  stage2_debate?: {
    bull_case?: string[] | string
    bear_case?: string[] | string
    bull?: string
    bear?: string
    composite_score?: number
    consensus_bias?: string
    agreement_pct?: number
    [key: string]: any
  }
  stage3_proposal?: {
    action?: string
    entry?: number | null
    sl?: number | null
    tp1?: number | null
    tp2?: number | null
    stop_distance_pct?: number | null
    confidence?: number | null
    rr_ratio?: number | null
    [key: string]: any
  }
  stage4_veto?: {
    vetoed?: boolean
    reasons?: string[]
    [key: string]: any
  }
  stage5_reflector?: {
    rules_count?: number
    latest_rule?: string
    recent_reflections?: Array<Record<string, any> | string>
    note?: string
    lesson?: string
    [key: string]: any
  }
  [key: string]: any
}

export interface OsBrainCycleResponse {
  decision_id?: string
  ts?: number | string
  ts_ms?: number
  elapsed_ms?: number
  symbol?: string
  action?: 'LONG' | 'SHORT' | 'HOLD' | string
  proposed_action?: 'LONG' | 'SHORT' | 'HOLD' | string
  decision?: 'LONG' | 'SHORT' | 'HOLD' | string
  llm_used?: boolean
  provider?: string
  model?: string
  summary?: string
  vetoed?: boolean
  veto_reason?: string | null
  veto_reasons?: string[]
  confidence?: number | null
  entry?: number | null
  sl?: number | null
  tp1?: number | null
  tp2?: number | null
  rr_ratio?: number | null
  stages?: OsBrainCycleStages
  specialists?: OsBrainSpecialist[] | Record<string, any>
  analysts?: OsBrainSpecialist[] | Record<string, any>
  debate?: {
    bull?: string
    bear?: string
    bull_case?: string[] | string
    bear_case?: string[] | string
    synthesis?: string
    [key: string]: any
  } | null
  proposal?: Record<string, any> | null
  devils_advocate?: {
    veto?: boolean
    vetoed?: boolean
    status?: string
    reasons?: string[]
    reason?: string
    critique?: string
    [key: string]: any
  } | null
  reflector?: {
    note?: string
    lesson?: string
    latest_rule?: string
    rules_count?: number
    learned_rules_count?: number
    rules?: string[]
    [key: string]: any
  } | null
  risk_verdict?: Record<string, any> | null
  [key: string]: any
}

export interface OsEventItem {
  seq?: number
  id?: string | number
  ts?: number | string
  timestamp?: number | string
  topic?: string
  event_type?: string
  source?: string
  level?: string
  symbol?: string | null
  summary?: string
  payload?: Record<string, any> | any
  [key: string]: any
}

export interface OsEventsResponse {
  events?: OsEventItem[]
  items?: OsEventItem[]
  seq?: number
  dropped?: number
  eps?: number
  [key: string]: any
}

// ─── Risk Ratchet, Vault & LLM Router ────────────────────────────────────────

export type RiskPresetKey = 'safe_live' | 'balanced' | 'aggressive_paper'

export interface RiskEvaluatePayload {
  symbol: string
  direction: 'LONG' | 'SHORT'
  entry_price: number
  stop_loss_px: number
  take_profit_px?: number
  equity_usd?: number
  requested_leverage?: number
  spread_bps?: number
  taker_fee_rate?: number
  slippage_bps?: number
  mmr?: number
  preset?: RiskPresetKey | string
}

export interface RiskEvaluateResponse {
  approved?: boolean
  verdict?: 'APPROVED' | 'REJECTED' | string
  reasons?: string[]
  warnings?: string[]
  rejection_reasons?: string[]
  position_size_usd?: number | null
  position_size_inr?: number | null
  notional_usd?: number | null
  margin_usd?: number | null
  quantity?: number | null
  qty_base?: number | null
  leverage?: number | null
  effective_leverage?: number | null
  risk_usd?: number | null
  risk_pct?: number | null
  stop_distance_pct?: number | null
  est_liq_price?: number | null
  liq_price?: number | null
  est_liq_dist_pct?: number | null
  liq_distance_pct?: number | null
  liq_buffer_ratio?: number | null
  liq_buffer_required?: number | null
  min_liq_buffer_mult?: number | null
  gross_rr?: number | null
  net_rr?: number | null
  min_net_rr?: number | null
  fee_slippage_usd?: number | null
  stage_label?: string | null
  ratchet_stage?: string | number | null
  locked_vault_usd?: number | null
  vault_locked_usd?: number | null
  [key: string]: any
}

export type VaultKeyName =
  | 'nvidia_api_key'
  | 'gemini_api_key'
  | 'opencode_api_key'
  | 'opencode_base_url'
  | 'delta_api_key'
  | 'delta_api_secret'
  | 'delta_env'
  | 'binance_api_key'
  | 'bybit_api_key'
  | 'hyperliquid_address'

export interface VaultEntryStatus {
  configured?: boolean
  set?: boolean
  masked?: string | null
  tail?: string | null
  value?: string | null
  source?: string | null
  [key: string]: any
}

export interface OsVaultResponse {
  entries?: Record<string, VaultEntryStatus | boolean | string | null>
  keys?: Record<string, VaultEntryStatus | boolean | string | null>
  backend?: string
  keyring_available?: boolean
  warning?: string
  [key: string]: any
}

export type LlmProviderKey = 'nvidia' | 'opencode' | 'gemini' | 'ollama' | 'custom'

export interface OsLlmConfig {
  active_provider: LlmProviderKey | string
  models: Record<string, string>
  base_urls: Record<string, string>
  daily_token_budget: number
  tokens_used_today: number
  max_tokens_per_call: number
  [key: string]: any
}

export interface OsLlmTestResponse {
  ok?: boolean
  status?: string
  provider?: string
  model?: string
  latency_ms?: number | null
  reply?: string | null
  error?: string | null
  message?: string | null
  [key: string]: any
}

// ─── Challenge, Autopilot & Arena ────────────────────────────────────────────

export interface ChallengeEquityPoint {
  trade?: number
  idx?: number
  label?: string
  equity_usd?: number | null
  equity_inr?: number | null
  vault_usd?: number | null
  vault_inr?: number | null
  ts?: number | string
  [key: string]: any
}

export interface OsChallengeStatus {
  seed_inr?: number | null
  seed_usd?: number | null
  usd_inr?: number | null
  target_usd?: number | null
  max_trades?: number | null
  trades_taken?: number | null
  trades_count?: number | null
  equity_inr?: number | null
  equity_usd?: number | null
  vault_locked_inr?: number | null
  vault_locked_usd?: number | null
  total_pnl_pct?: number | null
  win_rate?: number | null
  win_rate_pct?: number | null
  wr_band?: string | null
  profit_factor?: number | null
  expectancy_pct?: number | null
  max_drawdown_pct?: number | null
  progress_pct?: number | null
  preset?: RiskPresetKey | string
  active_mode?: string
  running?: boolean
  ratchet_stage?: string | number | null
  risk_pct?: number | null
  equity_curve?: ChallengeEquityPoint[]
  open_position?: Record<string, any> | null
  recent_trades?: Array<Record<string, any>>
  disclaimer?: string
  [key: string]: any
}

export interface OsAutopilotStatus {
  running?: boolean
  interval_sec?: number | null
  cycles_completed?: number | null
  last_cycle_ts?: number | string | null
  last_symbol?: string | null
  last_action?: string | null
  mode?: string
  [key: string]: any
}

export interface OsArenaBot {
  rank?: number
  id?: string
  name: string
  strategy?: string
  net_pnl_pct?: number | null
  equity_inr?: number | null
  equity_usd?: number | null
  win_rate?: number | null
  win_rate_pct?: number | null
  profit_factor?: number | null
  max_drawdown_pct?: number | null
  sharpe?: number | null
  sharpe_proxy?: number | null
  trades?: number | null
  trades_count?: number | null
  last_signal?: string | null
  status?: string | null
  [key: string]: any
}

export interface OsArenaLeaderboardResponse {
  ts?: number | string
  ts_ms?: number
  bots?: OsArenaBot[]
  leaderboard?: OsArenaBot[]
  entries?: OsArenaBot[]
  steps?: number | null
  cycle?: number | null
  cycles?: number | null
  step_count?: number | null
  [key: string]: any
}

export interface OsLedgerTradesResponse {
  trades?: Array<Record<string, any>>
  items?: Array<Record<string, any>>
  [key: string]: any
}

export interface OsLedgerCouncilResponse {
  decisions?: OsBrainCycleResponse[]
  items?: OsBrainCycleResponse[]
  council?: OsBrainCycleResponse[]
  [key: string]: any
}

export interface OsDeltaProductsResponse {
  products?: Array<Record<string, any>>
  count?: number
  source?: string
  env?: string
  [key: string]: any
}

// ─── API Helpers (all via centralized fetchJSON) ─────────────────────────────

export const getOsStatus = () => fetchJSON<OsStatusResponse>('/api/os/status', { timeoutMs: 8000 })

export const getOsTop15 = () => fetchJSON<OsTop15Universe>('/api/os/top15', { timeoutMs: 8000 })

export const getOsTop15Snapshot = () =>
  fetchJSON<OsTop15SnapshotResponse>('/api/os/data/top15-snapshot', { timeoutMs: 12000 })

export const getOsIct = (symbol: string, timeframe = '15m') =>
  fetchJSON<OsIctStructureResponse>(
    `/api/os/data/ict/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(timeframe)}`,
    { timeoutMs: 12000 }
  )

export const getOsLiqClusters = (symbol: string) =>
  fetchJSON<OsLiqClustersResponse>(`/api/os/data/liq-clusters/${encodeURIComponent(symbol)}`, {
    timeoutMs: 12000,
  })

export const runOsBrainCycle = (symbol?: string) =>
  fetchJSON<OsBrainCycleResponse>('/api/os/brain/cycle', {
    method: 'POST',
    timeoutMs: 25000,
    body: JSON.stringify(symbol ? { symbol } : {}),
  })

export const getOsEvents = (limit = 80, topic = '') => {
  const q = new URLSearchParams({ limit: String(limit) })
  if (topic.trim()) q.set('topic', topic.trim())
  return fetchJSON<OsEventsResponse>(`/api/os/events?${q}`, { timeoutMs: 8000 })
}

export const getOsRiskState = () => fetchJSON<OsRiskState>('/api/os/risk/state', { timeoutMs: 8000 })

export const setOsRiskPreset = (preset: RiskPresetKey) =>
  fetchJSON<OsRiskState>('/api/os/risk/preset', {
    method: 'PUT',
    timeoutMs: 8000,
    body: JSON.stringify({ preset }),
  })

export const evaluateOsRisk = (payload: RiskEvaluatePayload) =>
  fetchJSON<RiskEvaluateResponse>('/api/os/risk/evaluate', {
    method: 'POST',
    timeoutMs: 10000,
    body: JSON.stringify(payload),
  })

export const triggerOsKillSwitch = (reason = 'Manual operator panic stop') =>
  fetchJSON<OsRiskState>('/api/os/risk/kill-switch', {
    method: 'POST',
    timeoutMs: 8000,
    body: JSON.stringify({ reason }),
  })

export const resetOsKillSwitch = () =>
  fetchJSON<OsRiskState>('/api/os/risk/reset-kill', {
    method: 'POST',
    timeoutMs: 8000,
  })

export const getOsVault = () => fetchJSON<OsVaultResponse>('/api/os/vault', { timeoutMs: 8000 })

export const updateOsVault = (payload: Partial<Record<VaultKeyName, string>>) =>
  fetchJSON<OsVaultResponse>('/api/os/vault', {
    method: 'PUT',
    timeoutMs: 10000,
    body: JSON.stringify(payload),
  })

export const deleteOsVaultKey = (key: VaultKeyName) =>
  fetchJSON<OsVaultResponse>(`/api/os/vault/${encodeURIComponent(key)}`, {
    method: 'DELETE',
    timeoutMs: 8000,
  })

export const getOsLlmConfig = () => fetchJSON<OsLlmConfig>('/api/os/llm/config', { timeoutMs: 8000 })

export const updateOsLlmConfig = (payload: Partial<OsLlmConfig>) =>
  fetchJSON<OsLlmConfig>('/api/os/llm/config', {
    method: 'PUT',
    timeoutMs: 8000,
    body: JSON.stringify(payload),
  })

export const testOsLlm = () =>
  fetchJSON<OsLlmTestResponse>('/api/os/llm/test', {
    method: 'POST',
    timeoutMs: 25000,
  })

export const getOsChallengeStatus = () =>
  fetchJSON<OsChallengeStatus>('/api/os/challenge/status', { timeoutMs: 10000 })

export const resetOsChallenge = (seedInr = 1000, preset: RiskPresetKey = 'aggressive_paper') =>
  fetchJSON<OsChallengeStatus>('/api/os/challenge/reset', {
    method: 'POST',
    timeoutMs: 10000,
    body: JSON.stringify({ seed_inr: seedInr, preset }),
  })

export const startOsAutopilot = (intervalSec = 15) =>
  fetchJSON<OsAutopilotStatus>('/api/os/autopilot/start', {
    method: 'POST',
    timeoutMs: 10000,
    body: JSON.stringify({ interval_sec: intervalSec }),
  })

export const stopOsAutopilot = () =>
  fetchJSON<OsAutopilotStatus>('/api/os/autopilot/stop', {
    method: 'POST',
    timeoutMs: 8000,
  })

export const getOsAutopilotStatus = () =>
  fetchJSON<OsAutopilotStatus>('/api/os/autopilot/status', { timeoutMs: 8000 })

export const getOsArenaLeaderboard = () =>
  fetchJSON<OsArenaLeaderboardResponse>('/api/os/arena/leaderboard', { timeoutMs: 10000 })

export const stepOsArena = () =>
  fetchJSON<OsArenaLeaderboardResponse>('/api/os/arena/step', {
    method: 'POST',
    timeoutMs: 15000,
  })

export const getOsDeltaProducts = () =>
  fetchJSON<OsDeltaProductsResponse>('/api/os/delta/products', { timeoutMs: 10000 })

export const getOsLedgerTrades = (limit = 100) =>
  fetchJSON<OsLedgerTradesResponse>(`/api/os/ledger/trades?limit=${limit}`, { timeoutMs: 10000 })

export const getOsLedgerCouncil = (limit = 50) =>
  fetchJSON<OsLedgerCouncilResponse>(`/api/os/ledger/council?limit=${limit}`, { timeoutMs: 10000 })
