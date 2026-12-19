// Centralized API & WebSocket base URLs — single source of truth
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(/\/+$/, '')

const defaultWsBase = (() => {
  try {
    const u = new URL(API_BASE)
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
    return u.origin
  } catch {
    return 'ws://localhost:8000'
  }
})()

export const WS_BASE = (process.env.NEXT_PUBLIC_WS_URL || `${defaultWsBase}/ws`).replace(/\/+$/, '')
export const MARKET_WS_BASE = (process.env.NEXT_PUBLIC_MARKET_WS_URL || `${defaultWsBase}/ws/market`).replace(/\/+$/, '')

export interface FetchJSONOptions extends Omit<RequestInit, 'signal'> {
  timeoutMs?: number
  auth?: boolean
  token?: string | null
}

export class ApiError extends Error {
  status: number
  data: unknown

  constructor(message: string, status: number, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

function resolveUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl
  return `${API_BASE}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`
}

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem('token')
  } catch {
    return null
  }
}

/**
 * Typed JSON fetch wrapper with AbortController timeout, res.ok check,
 * optional Bearer token attachment, and structured error extraction.
 */
export async function fetchJSON<T = any>(pathOrUrl: string, opts: FetchJSONOptions = {}): Promise<T> {
  const { timeoutMs = 15000, auth = false, token, headers: rawHeaders, ...rest } = opts
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const headers = new Headers(rawHeaders)
  if (rest.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const effectiveToken = token !== undefined ? token : auth ? getStoredToken() : null
  if (effectiveToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${effectiveToken}`)
  }

  try {
    const res = await fetch(resolveUrl(pathOrUrl), {
      ...rest,
      headers,
      signal: controller.signal,
    })

    const text = await res.text()
    let data: any = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = text
      }
    }

    if (!res.ok) {
      const msg =
        (data && typeof data === 'object' && (data.detail || data.error || data.message)) ||
        `HTTP ${res.status}`
      throw new ApiError(String(msg), res.status, data)
    }

    return data as T
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new ApiError(`Request timed out after ${Math.round(timeoutMs / 1000)}s`, 408)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

// ─── Shared Response Types ───────────────────────────────────────────────────

export interface OverviewSymbolSnapshot {
  symbol: string
  price?: number | null
  change_24h_pct?: number | null
  sparkline_24h?: number[]
  funding_pct?: number | null
  funding?: number | null
  oi_delta_24h_pct?: number | null
  taker_ratio?: number | null
  cvd?: number | null
  vwap?: number | null
  spread_bps?: number | null
  realized_vol_24h_pct?: number | null
  vol_regime?: string | null
  rsi_14?: number | null
  source?: string
}

export interface OverviewSummary {
  ts?: number
  mode?: string
  stale_symbols?: string[]
  symbols?: OverviewSymbolSnapshot[]
  global?: {
    fear_greed?: { value: number; label: string; live?: boolean } | number | null
    btc_dominance?: number | null
    total_mcap_usd?: number | null
    mcap_change_24h?: number | null
    macro_risk?: string | null
    coinbase_premium_pct?: number | null
  }
}

export interface QuantRegimeResponse {
  symbol: string
  timeframe: string
  ts?: number
  regime: string
  vol_regime: string
  hurst_exponent?: number | null
  rv_close_pct?: number | null
  rv_parkinson_pct?: number | null
  rv_garman_klass_pct?: number | null
  rv_yang_zhang_pct?: number | null
  vol_percentile?: number | null
  bb_squeeze_percentile?: number | null
  zscore_ema50?: number | null
  zscore_vwap?: number | null
  adx_14?: number | null
  atr_pct?: number | null
  series?: Array<{ time: number; rv?: number | null; zscore?: number | null }>
}

export interface QuantRiskMetrics {
  ts?: number
  symbols?: string[]
  correlation_matrix?: number[][]
  covariance_matrix?: number[][]
  var_95_pct?: number | null
  var_99_pct?: number | null
  cvar_95_pct?: number | null
  beta_to_btc?: number | null
  sharpe?: number | null
  sortino?: number | null
  portfolio_positions?: Array<Record<string, any>>
  [key: string]: any
}

export interface QuantArbitrageResponse {
  ts?: number
  pairs?: Array<{
    coin: string
    best_long_venue?: string | null
    best_short_venue?: string | null
    spread_bps_8h?: number | null
    annualized_carry_pct?: number | null
    venues?: Record<string, { rate_pct: number | null; mark?: number | null; real: boolean }>
  }>
}

export interface OrderflowSummary {
  symbol: string
  ts?: number
  spread_bps?: number | null
  mid_price?: number | null
  l2_imbalance?: {
    band_0_1pct?: number | null
    band_0_5pct?: number | null
    band_1_0pct?: number | null
  }
  bid_depth_usd?: number | null
  ask_depth_usd?: number | null
  vpin_proxy?: number | null
  cvd_divergence?: 'bullish' | 'bearish' | 'none' | string
  absorption_score?: number | null
  top_bid_wall?: Record<string, any> | null
  top_ask_wall?: Record<string, any> | null
  source?: string
}

export interface PaperOpenParams {
  sl?: number
  tp1?: number
  tp2?: number
}

export interface BacktestOptions {
  fee_bps?: number
  slippage_bps?: number
}

// ─── Auth Helpers ────────────────────────────────────────────────────────────

export async function authMe(token: string) {
  return fetchJSON('/api/auth/me', { auth: true, token })
}

export async function authLogin(email: string, password: string) {
  return fetchJSON('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export async function authRegister(email: string, password: string, name: string) {
  return fetchJSON('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  })
}

// ─── Overview & Quant Analytics ──────────────────────────────────────────────

export async function getOverviewSummary(): Promise<OverviewSummary> {
  return fetchJSON<OverviewSummary>('/api/overview/summary', { timeoutMs: 15000 })
}

export async function getQuantRegime(
  symbol: string,
  timeframe = '1h',
  limit = 200
): Promise<QuantRegimeResponse> {
  const q = new URLSearchParams({ timeframe, limit: String(limit) })
  return fetchJSON<QuantRegimeResponse>(`/api/quant/regime/${symbol}?${q}`)
}

export async function getQuantRiskMetrics(): Promise<QuantRiskMetrics> {
  return fetchJSON<QuantRiskMetrics>('/api/quant/risk-metrics')
}

export async function getQuantArbitrage(): Promise<QuantArbitrageResponse> {
  return fetchJSON<QuantArbitrageResponse>('/api/quant/arbitrage')
}

export async function getOrderflowSummary(symbol: string): Promise<OrderflowSummary> {
  return fetchJSON<OrderflowSummary>(`/api/intel/orderflow-summary/${symbol}`)
}

// ─── v4: multi-exchange & microstructure ─────────────────────────────────────

export async function getExchanges() {
  return fetchJSON('/api/exchanges')
}

export async function getMode() {
  return fetchJSON('/api/mode')
}

export async function getKlines(symbol: string, exchange?: string, timeframe = '1m', limit = 100) {
  const q = new URLSearchParams({ timeframe, limit: String(limit) })
  if (exchange) q.set('exchange', exchange)
  return fetchJSON(`/api/klines/${symbol}?${q}`)
}

export async function getOrderbook(symbol: string, exchange?: string, limit = 20) {
  const q = new URLSearchParams({ limit: String(limit) })
  if (exchange) q.set('exchange', exchange)
  return fetchJSON(`/api/orderbook/${symbol}?${q}`)
}

export async function getCVD(symbol: string) {
  return fetchJSON(`/api/cvd/${symbol}`)
}

export async function getVolumeProfile(symbol: string) {
  return fetchJSON(`/api/volume-profile/${symbol}`)
}

export async function getFootprint(symbol: string) {
  return fetchJSON(`/api/footprint/${symbol}`)
}

export async function getOrderbookHeatmap(symbol: string) {
  return fetchJSON(`/api/orderbook-heatmap/${symbol}`)
}

// ─── v4.1: Advanced Intel ────────────────────────────────────────────────────

export async function getFundingMatrix() {
  return fetchJSON('/api/intel/funding-matrix')
}

export async function getOnchain() {
  return fetchJSON('/api/intel/onchain')
}

export async function getMacro(symbol?: string) {
  const q = symbol ? `?symbol=${encodeURIComponent(symbol)}` : ''
  return fetchJSON(`/api/intel/macro${q}`)
}

export async function getIntelNews() {
  return fetchJSON('/api/intel/news')
}

export async function getIntelPatterns(symbol: string) {
  return fetchJSON(`/api/intel/patterns/${symbol}`)
}

export async function getLiquidations(symbol: string) {
  return fetchJSON(`/api/intel/liquidations/${symbol}`)
}

export async function getRealFootprint(symbol: string, limit = 800) {
  return fetchJSON(`/api/intel/footprint/${symbol}?limit=${limit}`)
}

export async function getWhaleWalls(symbol: string, minUsd = 250000) {
  return fetchJSON(`/api/intel/whale-walls/${symbol}?min_usd=${minUsd}`)
}

export async function copilotAnalyzeMarkets() {
  return fetchJSON('/api/copilot/analyze', { method: 'POST', timeoutMs: 45000 })
}

export function createMarketWebSocket(onMessage: (data: any) => void) {
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let isClosed = false

  function connect() {
    if (isClosed) return
    ws = new WebSocket(MARKET_WS_BASE)

    ws.onopen = () => {
      ws?.send(JSON.stringify({ type: 'subscribe' }))
    }

    ws.onmessage = (event) => {
      try {
        onMessage(JSON.parse(event.data))
      } catch {}
    }

    ws.onclose = () => {
      if (!isClosed) reconnectTimer = setTimeout(connect, 3000)
    }

    ws.onerror = () => ws?.close()
  }

  connect()

  return {
    close: () => {
      isClosed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
    },
  }
}

export async function getVerdict(symbol: string) {
  return fetchJSON(`/api/verdict/${symbol}`)
}

export async function getLanes(symbol: string) {
  return fetchJSON(`/api/lanes/${symbol}`)
}

export async function getPrice(symbol: string) {
  return fetchJSON(`/api/price/${symbol}`)
}

export async function getSignalHistory(symbol: string, limit = 50) {
  return fetchJSON(`/api/signals/history?symbol=${encodeURIComponent(symbol)}&limit=${limit}`)
}

export async function copilotChat(message: string, symbol = 'BTCUSDT') {
  return fetchJSON('/api/copilot', {
    method: 'POST',
    timeoutMs: 45000,
    body: JSON.stringify({ message, symbol }),
  })
}

export async function runSimulation(symbol: string, shockPct: number, portfolioValue = 10000) {
  return fetchJSON('/api/simulate', {
    method: 'POST',
    body: JSON.stringify({ symbol, shock_pct: shockPct, portfolio_value: portfolioValue }),
  })
}

export function createWebSocket(onMessage: (data: any) => void) {
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let isClosed = false

  function connect() {
    if (isClosed) return
    ws = new WebSocket(WS_BASE)

    ws.onopen = () => {
      console.log('[ws] connected')
    }

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        onMessage(data)
      } catch {}
    }

    ws.onclose = () => {
      if (!isClosed) {
        reconnectTimer = setTimeout(connect, 3000)
      }
    }

    ws.onerror = () => {
      ws?.close()
    }
  }

  connect()

  return {
    close: () => {
      isClosed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
    },
    send: (data: any) => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data))
      }
    },
  }
}

export function createBinanceWebSocket(symbol: string, onPrice: (price: number) => void) {
  const stream = symbol.toLowerCase().replace('usdt', 'usdt@trade')
  const url = `wss://stream.binance.com:9443/ws/${stream}`
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let isClosed = false

  function connect() {
    if (isClosed) return
    ws = new WebSocket(url)

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        if (data.p) onPrice(parseFloat(data.p))
      } catch {}
    }

    ws.onclose = () => {
      if (!isClosed) {
        reconnectTimer = setTimeout(connect, 5000)
      }
    }

    ws.onerror = () => ws?.close()
  }

  connect()

  return {
    close: () => {
      isClosed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ws?.close()
    },
  }
}

// ─── Strategies & Signals ────────────────────────────────────────────────────

export async function getStrategies(token?: string | null) {
  return fetchJSON('/api/strategies/list', { auth: true, token })
}

export async function getMyStrategies(token?: string | null) {
  return fetchJSON('/api/strategies/my', { auth: true, token })
}

export async function configureStrategy(
  strategyKey: string,
  symbol: string,
  isEnabled: boolean,
  token?: string | null
) {
  return fetchJSON('/api/strategies/configure', {
    method: 'POST',
    auth: true,
    token,
    body: JSON.stringify({ strategy_key: strategyKey, symbol, is_enabled: isEnabled }),
  })
}

export async function runAllStrategies(token?: string | null) {
  return fetchJSON('/api/strategies/run-all', {
    method: 'POST',
    auth: true,
    token,
    timeoutMs: 30000,
  })
}

export async function getStrategySignals(token?: string | null) {
  return fetchJSON('/api/strategies/signals', { auth: true, token })
}

// ─── Telegram Alerts ─────────────────────────────────────────────────────────

export async function getTelegramStatus(token?: string | null) {
  return fetchJSON('/api/telegram/status', { auth: true, token })
}

export async function connectTelegram(botToken: string, chatId: string, token?: string | null) {
  return fetchJSON('/api/telegram/connect', {
    method: 'POST',
    auth: true,
    token,
    body: JSON.stringify({ bot_token: botToken, chat_id: chatId }),
  })
}

export async function disconnectTelegram(token?: string | null) {
  return fetchJSON('/api/telegram/disconnect', {
    method: 'POST',
    auth: true,
    token,
  })
}

export async function sendTelegramAlert(message: string, token?: string | null) {
  return fetchJSON('/api/telegram/send', {
    method: 'POST',
    auth: true,
    token,
    body: JSON.stringify({ message }),
  })
}

// ─── deeepr-style feature suite ──────────────────────────────────────────────

export async function getAnalyze(symbol: string, timeframe = '1h') {
  return fetchJSON(`/api/analyze/${symbol}?timeframe=${encodeURIComponent(timeframe)}`)
}

export async function compileStrategy(text: string) {
  return fetchJSON('/api/strategies/compile', {
    method: 'POST',
    timeoutMs: 45000,
    body: JSON.stringify({ text }),
  })
}

export async function getStrategyTemplates() {
  return fetchJSON('/api/strategies/templates')
}

export async function runBacktest(
  symbol: string,
  rules: any,
  limit = 400,
  options?: BacktestOptions
) {
  const payload: Record<string, any> = { symbol, rules, limit }
  if (options?.fee_bps !== undefined) payload.fee_bps = options.fee_bps
  if (options?.slippage_bps !== undefined) payload.slippage_bps = options.slippage_bps
  return fetchJSON('/api/backtest', {
    method: 'POST',
    timeoutMs: 45000,
    body: JSON.stringify(payload),
  })
}

export async function getPaperState() {
  return fetchJSON('/api/paper/state')
}

export async function paperOpen(
  symbol: string,
  side: 'long' | 'short',
  usd: number,
  risk?: PaperOpenParams
) {
  const payload: Record<string, any> = { symbol, side, usd }
  if (risk?.sl !== undefined) payload.sl = risk.sl
  if (risk?.tp1 !== undefined) payload.tp1 = risk.tp1
  if (risk?.tp2 !== undefined) payload.tp2 = risk.tp2
  return fetchJSON('/api/paper/open', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function paperClose(id: string) {
  return fetchJSON('/api/paper/close', {
    method: 'POST',
    body: JSON.stringify({ id }),
  })
}

export async function paperReset() {
  return fetchJSON('/api/paper/reset', { method: 'POST' })
}

export async function getMarketSessions() {
  return fetchJSON('/api/market-sessions')
}

export async function getBrief() {
  return fetchJSON('/api/brief', { timeoutMs: 45000 })
}

export async function getGradedSignals(symbol?: string, strategy?: string, timeframe = '15m') {
  const q = new URLSearchParams()
  if (symbol) q.set('symbol', symbol)
  if (strategy) q.set('strategy', strategy)
  if (timeframe) q.set('timeframe', timeframe)
  const qs = q.toString()
  return fetchJSON(`/api/signals/graded${qs ? `?${qs}` : ''}`)
}

export async function simulateScenario(shocks?: number[]) {
  return fetchJSON('/api/scenarios/simulate', {
    method: 'POST',
    body: JSON.stringify(shocks ? { shocks } : {}),
  })
}

export async function getOiSeries(symbol: string, period = '1h', limit = 48) {
  const q = new URLSearchParams({ symbol, period, limit: String(limit) })
  return fetchJSON(`/api/intel/oi-series?${q}`)
}

export async function getTakerVolume(symbol: string, period = '1h', limit = 24) {
  const q = new URLSearchParams({ symbol, period, limit: String(limit) })
  return fetchJSON(`/api/intel/taker-volume?${q}`)
}

export async function getCoinbasePremium() {
  return fetchJSON('/api/intel/coinbase-premium')
}
