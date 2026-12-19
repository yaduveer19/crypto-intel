'use client'
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  getPaperState,
  getQuantRiskMetrics,
  paperClose,
  paperOpen,
  paperReset,
  simulateScenario,
  type QuantRiskMetrics,
} from '@/lib/api'

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const SIZE_PRESETS = [250, 500, 1000, 2500]

const fmtUsd = (p?: number | null, opts?: { signed?: boolean; dp?: number }): string => {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '—'
  const n = Number(p)
  const abs = Math.abs(n)
  const maxDp = opts?.dp ?? (abs > 0 && abs < 10 ? 4 : 2)
  const minDp = abs >= 1000 ? 0 : Math.min(2, maxDp)
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: minDp,
    maximumFractionDigits: maxDp,
  })
  const sign = n < 0 ? '-' : opts?.signed && n > 0 ? '+' : ''
  return `${sign}$${formatted}`
}

const fmtPct = (v?: number | null, dp = 2, signed = false): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  return `${signed && n > 0 ? '+' : ''}${n.toFixed(dp)}%`
}

const fmtNum = (v?: number | null, dp = 2): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  return Number(v).toFixed(dp)
}

const pnlCls = (p?: number | null): string => {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return 'text-text-secondary'
  return Number(p) >= 0 ? 'text-accent-green' : 'text-accent-red'
}

const computeRR = (side: string, entry?: number | null, sl?: number | null, tp1?: number | null): number | null => {
  if (entry == null || sl == null || tp1 == null) return null
  const e = Number(entry)
  const s = Number(sl)
  const t = Number(tp1)
  if (!Number.isFinite(e) || !Number.isFinite(s) || !Number.isFinite(t) || e <= 0) return null
  const isShort = String(side).toLowerCase().startsWith('s')
  const risk = isShort ? s - e : e - s
  const reward = isShort ? e - t : t - e
  if (risk <= 0 || reward <= 0) return null
  return reward / risk
}

const corrColor = (val: number): string => {
  if (!Number.isFinite(val)) return 'rgba(255,255,255,0.03)'
  if (val >= 0.999) return 'rgba(217, 168, 78, 0.24)'
  if (val >= 0) {
    const alpha = Math.min(0.45, 0.08 + val * 0.35)
    return `rgba(53, 217, 154, ${alpha.toFixed(2)})`
  }
  const alpha = Math.min(0.45, 0.08 + Math.abs(val) * 0.35)
  return `rgba(244, 88, 111, ${alpha.toFixed(2)})`
}

const ChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-dark-900/95 border border-accent-gold/30 rounded-lg px-3 py-2 text-xs shadow-xl backdrop-blur">
      {label !== undefined && <div className="text-text-muted font-mono mb-1">{label}</div>}
      {payload.map((entry: any, i: number) => (
        <div key={i} className="flex items-center justify-between gap-4 font-mono tabular-nums">
          <span className="text-text-secondary">{entry.name}</span>
          <span className="text-text-primary font-semibold">{fmtUsd(entry.value, { dp: 2 })}</span>
        </div>
      ))}
    </div>
  )
}

export default function PaperPage() {
  const [state, setState] = useState<any>(null)
  const [risk, setRisk] = useState<QuantRiskMetrics | null>(null)
  const [riskErr, setRiskErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const [symbol, setSymbol] = useState('BTCUSDT')
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [usd, setUsd] = useState('500')
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [scenario, setScenario] = useState<any>(null)
  const [scenBusy, setScenBusy] = useState(false)

  const flash = useCallback((type: 'ok' | 'err', text: string) => {
    setMsg({ type, text })
    setTimeout(() => setMsg((prev) => (prev?.text === text ? null : prev)), 6000)
  }, [])

  const refreshState = useCallback(async (showSpin = false) => {
    if (showSpin) setRefreshing(true)
    try {
      const s = await getPaperState()
      setState(s)
      setErr('')
      setLastUpdated(new Date())
    } catch (e: any) {
      setErr(`Cannot reach paper engine: ${e?.message || 'unknown error'}`)
    }
    setLoading(false)
    if (showSpin) setRefreshing(false)
  }, [])

  const refreshRisk = useCallback(async () => {
    try {
      const r = await getQuantRiskMetrics()
      setRisk(r)
      setRiskErr('')
    } catch (e: any) {
      setRisk(null)
      setRiskErr(e?.message || 'Risk metrics unavailable')
    }
  }, [])

  useEffect(() => {
    refreshState()
    refreshRisk()
    const markInterval = setInterval(() => refreshState(false), 10000)
    const riskInterval = setInterval(() => refreshRisk(), 30000)
    return () => {
      clearInterval(markInterval)
      clearInterval(riskInterval)
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [refreshState, refreshRisk])

  const open = async () => {
    const amt = parseFloat(usd)
    if (!Number.isFinite(amt) || amt <= 0) {
      flash('err', 'Enter a valid positive USD size.')
      return
    }
    if (amt > (Number(state?.balance) || 0)) {
      flash('err', `Amount exceeds available balance (${fmtUsd(state?.balance)}).`)
      return
    }
    setBusy(true)
    try {
      const r = await paperOpen(symbol, side, amt)
      if (r?.error) flash('err', String(r.error))
      else if (r?.position) flash('ok', `Opened ${side.toUpperCase()} ${symbol}: ${fmtUsd(amt)} @ ${fmtUsd(r.position.entry)}`)
      await Promise.all([refreshState(false), refreshRisk()])
    } catch (e: any) {
      flash('err', e?.message || 'Failed to open position.')
    }
    setBusy(false)
  }

  const close = async (id: string) => {
    setBusy(true)
    try {
      const r = await paperClose(id)
      if (r?.error) flash('err', String(r.error))
      else if (r?.pnl !== undefined) {
        flash('ok', `Closed @ ${fmtUsd(r.exit)} — PnL ${fmtUsd(r.pnl, { signed: true })} (${fmtPct(r.pnl_pct, 2, true)})`)
      }
      await Promise.all([refreshState(false), refreshRisk()])
    } catch (e: any) {
      flash('err', e?.message || 'Failed to close position.')
    }
    setBusy(false)
  }

  const handleResetClick = async () => {
    if (!confirmReset) {
      setConfirmReset(true)
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
      resetTimerRef.current = setTimeout(() => setConfirmReset(false), 5000)
      return
    }
    setConfirmReset(false)
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    setBusy(true)
    try {
      await paperReset()
      await Promise.all([refreshState(false), refreshRisk()])
      setScenario(null)
      flash('ok', 'Account reset to $10,000.00.')
    } catch (e: any) {
      flash('err', `Reset failed: ${e?.message || 'unknown error'}`)
    }
    setBusy(false)
  }

  const runScenario = async () => {
    setScenBusy(true)
    try {
      setScenario(await simulateScenario())
    } catch (e: any) {
      flash('err', `Scenario failed: ${e?.message || 'unknown error'}`)
    }
    setScenBusy(false)
  }

  const positions = Array.isArray(state?.positions) ? state.positions : []
  const history = Array.isArray(state?.history) ? state.history : []
  const equityHistory = Array.isArray(state?.equity_history) ? state.equity_history : []

  const wins = history.filter((h: any) => Number(h.pnl) > 0).length
  const winRate = history.length ? Math.round((wins / history.length) * 100) : null
  const totalPnl = history.reduce((a: number, h: any) => a + (Number(h.pnl) || 0), 0)
  const openPnl = positions.reduce((a: number, p: any) => a + (Number(p.upnl) || 0), 0)

  const allocationData = useMemo(() => {
    const map = new Map<string, number>()
    const cash = Math.max(0, Number(state?.balance) || 0)
    if (cash > 0) map.set('CASH', cash)
    positions.forEach((p: any) => {
      const sym = String(p.symbol || 'OTHER').replace('USDT', '')
      const val = Math.max(0, Number(p.cost_usd ?? p.notional) || 0)
      map.set(sym, (map.get(sym) || 0) + val)
    })
    return Array.from(map.entries()).map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
  }, [state?.balance, positions])

  const equitySeries = useMemo(() => {
    return equityHistory.map((pt: any) => ({
      time: pt.t ? new Date(Number(pt.t) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
      equity: Number(pt.equity) || 0,
    }))
  }, [equityHistory])

  const allocColors: Record<string, string> = {
    CASH: '#5d6779',
    BTC: '#d9a84e',
    ETH: '#5b9dff',
    SOL: '#35d99a',
  }

  const corrSymbols: string[] = useMemo(() => {
    if (Array.isArray(risk?.assets) && risk.assets.length > 0) return risk.assets.map(String)
    if (Array.isArray(risk?.symbols) && risk.symbols.length > 0) return risk.symbols.map(String)
    const cm = risk?.correlation_matrix
    if (cm && !Array.isArray(cm) && typeof cm === 'object') {
      const keys = Object.keys(cm)
      if (keys.length > 0) return keys
    }
    return []
  }, [risk])

  const getCorrVal = (rowSym: string, colSym: string, rIdx: number, cIdx: number): number => {
    const cm: any = risk?.correlation_matrix
    if (!cm) return NaN
    if (Array.isArray(cm)) return Number(cm[rIdx]?.[cIdx])
    if (typeof cm === 'object') return Number(cm[rowSym]?.[colSym])
    return NaN
  }

  const var95 = risk?.var_95_hist_pct ?? risk?.var_95_pct ?? risk?.var_95_param_pct ?? null
  const var99 = risk?.var_99_hist_pct ?? risk?.var_99_pct ?? null
  const cvar95 = risk?.cvar_95_pct ?? null
  const portVol = risk?.portfolio_vol_ann_pct ?? null
  const portBeta = risk?.portfolio_beta_btc ?? risk?.beta_to_btc ?? null
  const portSharpe = risk?.paper_sharpe ?? risk?.sharpe ?? null
  const portSortino = risk?.paper_sortino ?? risk?.sortino ?? null

  const hasCorrMatrix = corrSymbols.length > 0 && risk?.correlation_matrix != null

  if (loading && !state) {
    return (
      <div className="space-y-4">
        <div className="h-9 w-56 bg-dark-700/80 rounded-lg animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
          ))}
        </div>
        <div className="h-64 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label-micro text-accent-gold mb-1.5">Virtual Execution Desk</div>
          <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Paper Trading</h1>
          <div className="flex items-center gap-2 text-text-muted text-xs mt-0.5 font-mono">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-green animate-pulse-dot" />
            <span>10s live mark refresh</span>
            {lastUpdated && <span>· {lastUpdated.toLocaleTimeString()}</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => { refreshState(true); refreshRisk() }}
            disabled={refreshing}
            aria-label="Refresh paper desk"
            className="bg-dark-850 border border-white/[0.08] text-text-secondary hover:text-accent-gold hover:border-accent-gold/30 p-2 rounded-lg transition disabled:opacity-40"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={runScenario}
            disabled={scenBusy}
            className="flex items-center gap-1.5 bg-accent-gold/12 text-accent-gold border border-accent-gold/30 hover:bg-accent-gold/20 px-3.5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-40"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{scenBusy ? 'Simulating...' : 'Scenario Shock Sim'}</span>
          </button>

          {/* Inline two-step confirm reset */}
          {confirmReset ? (
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleResetClick}
                disabled={busy}
                className="flex items-center gap-1.5 bg-accent-red/20 text-accent-red border border-accent-red/40 hover:bg-accent-red/30 px-3 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Confirm Reset ($10k)</span>
              </button>
              <button
                onClick={() => setConfirmReset(false)}
                className="bg-dark-850 text-text-secondary border border-white/[0.08] hover:text-text-primary px-2.5 py-2 rounded-lg text-xs transition"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={handleResetClick}
              disabled={busy}
              className="flex items-center gap-1.5 bg-accent-red/10 text-accent-red border border-accent-red/25 hover:bg-accent-red/20 px-3.5 py-2 rounded-lg text-xs font-medium transition disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline feedback */}
      {err && (
        <div className="flex items-center gap-2.5 bg-accent-red/10 border border-accent-red/30 text-accent-red rounded-lg px-4 py-2.5 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}
      {msg && (
        <div
          className={`flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs border font-mono tabular-nums ${
            msg.type === 'ok'
              ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
              : 'bg-accent-red/10 border-accent-red/30 text-accent-red'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[
          { label: 'Available Balance', value: fmtUsd(state?.balance), cls: 'text-text-primary' },
          { label: 'Live Equity', value: fmtUsd(state?.equity), cls: 'text-accent-gold' },
          { label: 'Unrealized PnL', value: positions.length ? fmtUsd(openPnl, { signed: true }) : fmtUsd(0), cls: pnlCls(openPnl) },
          {
            label: 'Realized / Win Rate',
            value: `${fmtUsd(totalPnl, { signed: true })}${winRate !== null ? ` · ${winRate}%` : ''}`,
            cls: pnlCls(totalPnl),
          },
        ].map((k) => (
          <div key={k.label} className="glass rounded-xl p-4">
            <div className="label-micro text-text-muted mb-1.5">{k.label}</div>
            <div className={`text-xl font-mono tabular-nums font-bold ${k.cls}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Charts Row: Allocation + Equity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-accent-gold" />
              <h2 className="text-sm font-semibold text-text-primary">Capital Allocation</h2>
            </div>
            <span className="text-[11px] font-mono text-text-muted">{allocationData.length} buckets</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={allocationData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#9aa3b8', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                  width={60}
                />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
                <Bar dataKey="value" name="Allocated" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {allocationData.map((entry, idx) => (
                    <Cell key={idx} fill={allocColors[entry.name] || '#9d7bfa'} fillOpacity={0.85} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-accent-green" />
              <h2 className="text-sm font-semibold text-text-primary">Equity Curve</h2>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-text-muted">{equitySeries.length} snapshots</span>
          </div>
          {equitySeries.length >= 2 ? (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={equitySeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="paperEqGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#d9a84e" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#d9a84e" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                    width={64}
                  />
                  <Tooltip content={<ChartTooltip />} />
                  <Area type="monotone" dataKey="equity" name="Equity" stroke="#d9a84e" strokeWidth={2} fill="url(#paperEqGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-44 flex items-center justify-center text-xs text-text-muted border border-dashed border-white/[0.08] rounded-lg">
              Open or close a trade to begin plotting equity snapshots.
            </div>
          )}
        </div>
      </div>

      {/* Portfolio Risk & VaR / Correlation Card */}
      <div className="glass rounded-xl p-5 hairline-gold">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-accent-gold" />
            <h2 className="text-sm font-semibold text-text-primary">Portfolio Risk, VaR &amp; Correlation</h2>
          </div>
          <span className="label-micro text-text-muted">Quant Risk Engine</span>
        </div>

        {risk ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {[
                { label: 'VaR (95%)', value: fmtPct(var95, 2), cls: 'text-accent-yellow' },
                { label: 'VaR (99%)', value: fmtPct(var99, 2), cls: 'text-accent-red' },
                { label: 'CVaR (95%)', value: fmtPct(cvar95, 2), cls: 'text-accent-red' },
                { label: 'Port Beta (BTC)', value: fmtNum(portBeta, 2), cls: 'text-text-primary' },
                { label: 'Sharpe', value: fmtNum(portSharpe, 2), cls: Number(portSharpe) >= 0 ? 'text-accent-green' : 'text-accent-red' },
                { label: 'Sortino', value: fmtNum(portSortino, 2), cls: Number(portSortino) >= 0 ? 'text-accent-green' : 'text-accent-red' },
              ].map((m) => (
                <div key={m.label} className="bg-dark-850/80 border border-white/[0.06] rounded-lg px-3 py-2.5">
                  <div className="label-micro text-text-muted mb-1">{m.label}</div>
                  <div className={`text-base font-mono tabular-nums font-semibold ${m.cls}`}>{m.value}</div>
                </div>
              ))}
              {portVol !== null && (
                <div className="col-span-2 sm:col-span-3 flex items-center justify-between bg-dark-850/60 border border-white/[0.05] rounded-lg px-3 py-2 text-[11px] font-mono tabular-nums">
                  <span className="text-text-muted">Portfolio Annualized Volatility</span>
                  <span className="text-accent-gold font-semibold">{fmtPct(portVol, 2)}</span>
                </div>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="label-micro text-text-muted mb-2">3×3 Asset Correlation Matrix</div>
              {hasCorrMatrix ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono tabular-nums border-separate border-spacing-1">
                    <thead>
                      <tr>
                        <th className="w-16" />
                        {corrSymbols.slice(0, 3).map((sym) => (
                          <th key={sym} className="text-center text-text-secondary font-medium py-1">
                            {String(sym).replace('USDT', '')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {corrSymbols.slice(0, 3).map((rowSym, rIdx) => (
                        <tr key={rowSym}>
                          <td className="text-text-secondary font-medium pr-2 py-1.5">
                            {String(rowSym).replace('USDT', '')}
                          </td>
                          {corrSymbols.slice(0, 3).map((colSym, cIdx) => {
                            const val = getCorrVal(rowSym, colSym, rIdx, cIdx)
                            return (
                              <td
                                key={colSym}
                                style={{ backgroundColor: corrColor(val) }}
                                className="text-center rounded-md py-2 px-2 text-text-primary font-semibold border border-white/[0.06]"
                              >
                                {Number.isFinite(val) ? val.toFixed(2) : '—'}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-text-muted bg-dark-850/60 border border-white/[0.06] rounded-lg px-3 py-4 text-center">
                  Correlation matrix unavailable.
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-text-muted py-2 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{riskErr || 'Loading portfolio risk metrics...'}</span>
          </div>
        )}
      </div>

      {/* Open Position Ticket */}
      <div className="glass rounded-xl p-5">
        <h2 className="text-sm font-semibold text-text-primary mb-4">New Paper Order</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label-micro text-text-muted block mb-1.5">Symbol</label>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="bg-dark-850 text-text-primary rounded-lg px-3 py-2 border border-white/[0.09] text-xs font-mono focus:outline-none focus:border-accent-gold/50"
            >
              {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          <div>
            <label className="label-micro text-text-muted block mb-1.5">Side</label>
            <div className="flex bg-dark-850 rounded-lg border border-white/[0.09] p-1">
              {(['long', 'short'] as const).map((sd) => (
                <button
                  key={sd}
                  onClick={() => setSide(sd)}
                  className={`flex items-center gap-1 px-3.5 py-1 rounded text-xs font-semibold transition ${
                    side === sd
                      ? sd === 'long'
                        ? 'bg-accent-green/20 text-accent-green'
                        : 'bg-accent-red/20 text-accent-red'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {sd === 'long' ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                  <span>{sd.toUpperCase()}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="label-micro text-text-muted block mb-1.5">Size (USD)</label>
            <div className="relative">
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-text-muted">$</span>
              <input
                value={usd}
                onChange={(e) => setUsd(e.target.value)}
                inputMode="decimal"
                className="bg-dark-850 text-text-primary rounded-lg pl-6 pr-3 py-2 border border-white/[0.09] text-xs font-mono tabular-nums w-28 focus:outline-none focus:border-accent-gold/50"
              />
            </div>
          </div>

          <div className="flex items-center gap-1 pb-0.5">
            {SIZE_PRESETS.map((preset) => (
              <button
                key={preset}
                onClick={() => setUsd(String(preset))}
                className="px-2 py-1.5 rounded bg-dark-850 border border-white/[0.06] text-[10px] font-mono tabular-nums text-text-muted hover:text-accent-gold transition"
              >
                ${preset.toLocaleString()}
              </button>
            ))}
          </div>

          <button
            onClick={open}
            disabled={busy}
            className="bg-accent-gold/18 text-accent-gold border border-accent-gold/35 hover:bg-accent-gold/28 px-5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-40"
          >
            {busy ? 'Executing...' : 'Open Position'}
          </button>
        </div>
      </div>

      {/* Open Positions */}
      <div className="glass rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-text-primary">Open Positions ({positions.length})</h2>
          {positions.length > 0 && (
            <span className={`text-xs font-mono tabular-nums font-semibold ${pnlCls(openPnl)}`}>
              Net uPnL: {fmtUsd(openPnl, { signed: true })}
            </span>
          )}
        </div>
        {positions.length === 0 ? (
          <p className="text-text-muted text-xs">No open positions. Stage a trade above or from the Analyze terminal.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="label-micro text-text-muted border-b border-white/[0.07]">
                  <th className="text-left py-2.5 pr-3">Symbol</th>
                  <th className="text-left py-2.5 pr-3">Side</th>
                  <th className="text-right py-2.5 px-2">Size</th>
                  <th className="text-right py-2.5 px-2">Entry</th>
                  <th className="text-right py-2.5 px-2">Mark</th>
                  <th className="text-left py-2.5 px-3">Risk Levels (SL / TP1 / TP2 / R:R)</th>
                  <th className="text-right py-2.5 px-2">uPnL</th>
                  <th className="text-right py-2.5 pl-2" />
                </tr>
              </thead>
              <tbody>
                {positions.map((p: any) => {
                  const tp1 = p.tp1 ?? p.tp
                  const tp2 = p.tp2
                  const rr = p.rr_ratio ?? computeRR(p.side, p.entry, p.sl, tp1)
                  return (
                    <tr key={p.id} className="border-b border-white/[0.045] hover:bg-white/[0.02] transition">
                      <td className="py-3 pr-3 text-text-primary font-mono font-semibold">{p.symbol}</td>
                      <td className="py-3 pr-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                          p.side === 'long'
                            ? 'bg-accent-green/12 text-accent-green border-accent-green/30'
                            : 'bg-accent-red/12 text-accent-red border-accent-red/30'
                        }`}>
                          {String(p.side).toUpperCase()}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-text-secondary">{fmtUsd(p.cost_usd)}</td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-text-primary">{fmtUsd(p.entry)}</td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-accent-gold">{fmtUsd(p.mark)}</td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums text-[10px]">
                          {p.sl != null ? (
                            <span className="px-1.5 py-0.5 rounded bg-accent-red/10 text-accent-red border border-accent-red/25">
                              SL {fmtUsd(p.sl)}
                            </span>
                          ) : null}
                          {tp1 != null ? (
                            <span className="px-1.5 py-0.5 rounded bg-accent-green/10 text-accent-green border border-accent-green/25">
                              TP1 {fmtUsd(tp1)}
                            </span>
                          ) : null}
                          {tp2 != null ? (
                            <span className="px-1.5 py-0.5 rounded bg-accent-blue/10 text-accent-blue border border-accent-blue/25">
                              TP2 {fmtUsd(tp2)}
                            </span>
                          ) : null}
                          {rr != null ? (
                            <span className="px-1.5 py-0.5 rounded bg-accent-gold/12 text-accent-gold border border-accent-gold/30">
                              {Number(rr).toFixed(2)}R
                            </span>
                          ) : null}
                          {p.sl == null && tp1 == null && tp2 == null && (
                            <span className="text-text-muted">No SL/TP attached</span>
                          )}
                        </div>
                      </td>
                      <td className={`py-3 px-2 text-right font-mono tabular-nums font-semibold ${pnlCls(p.upnl)}`}>
                        <div>{fmtUsd(p.upnl, { signed: true })}</div>
                        {p.pnl_pct !== undefined && (
                          <div className="text-[10px] opacity-80">{fmtPct(p.pnl_pct, 2, true)}</div>
                        )}
                      </td>
                      <td className="py-3 pl-2 text-right">
                        <button
                          onClick={() => close(p.id)}
                          disabled={busy}
                          className="bg-accent-red/12 text-accent-red border border-accent-red/25 hover:bg-accent-red/22 px-3 py-1 rounded-md text-[11px] font-medium transition disabled:opacity-40"
                        >
                          Close
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Scenario Shock Results */}
      {scenario && (
        <div className="glass rounded-xl p-5">
          <h2 className="text-sm font-semibold text-text-primary mb-1">Scenario Shock Simulation</h2>
          <p className="text-text-muted text-xs mb-4 font-mono tabular-nums">
            {scenario.open_positions ?? 0} open position(s) · ref price {fmtUsd(scenario.reference_price)}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {(scenario.grid || []).map((g: any) => (
              <div
                key={g.shock_pct}
                className={`rounded-lg p-3 border ${
                  g.sl_triggers && g.sl_triggers.length
                    ? 'bg-accent-red/10 border-accent-red/30'
                    : g.equity_change_pct >= 0
                    ? 'bg-accent-green/8 border-accent-green/20'
                    : 'bg-dark-850/80 border-white/[0.06]'
                }`}
              >
                <div className={`text-lg font-mono tabular-nums font-bold ${g.equity_change_pct >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>
                  {g.shock_pct > 0 ? '+' : ''}{g.shock_pct}%
                </div>
                <div className="text-xs font-mono tabular-nums text-text-secondary mt-1">
                  Eq {fmtUsd(g.equity_after)}
                </div>
                <div className={`text-xs font-mono tabular-nums ${pnlCls(g.positions_pnl)}`}>
                  PnL {fmtUsd(g.positions_pnl, { signed: true })}
                </div>
                {!!(g.sl_triggers || []).length && (
                  <div className="text-[10px] text-accent-red mt-1 font-mono">
                    SL hit: {g.sl_triggers.map((t: any) => t?.symbol || t).join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Closed History */}
      <div className="glass rounded-xl p-5">
        <h2 className="text-sm font-semibold text-text-primary mb-4">Trade History ({history.length})</h2>
        {history.length === 0 ? (
          <p className="text-text-muted text-xs">No closed trades yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="label-micro text-text-muted border-b border-white/[0.07]">
                  <th className="text-left py-2.5 pr-3">Symbol</th>
                  <th className="text-left py-2.5 pr-3">Side</th>
                  <th className="text-right py-2.5 px-2">Entry</th>
                  <th className="text-right py-2.5 px-2">Exit</th>
                  <th className="text-right py-2.5 px-2">PnL</th>
                  <th className="text-right py-2.5 pl-2">Closed</th>
                </tr>
              </thead>
              <tbody>
                {[...history].slice(0, 25).map((h: any, i: number) => (
                  <tr key={h.id || i} className="border-b border-white/[0.045] hover:bg-white/[0.02] transition">
                    <td className="py-2.5 pr-3 text-text-primary font-mono font-medium">{h.symbol}</td>
                    <td className={`py-2.5 pr-3 font-mono font-semibold ${h.side === 'long' ? 'text-accent-green' : 'text-accent-red'}`}>
                      {String(h.side || '').toUpperCase()}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-text-secondary">{fmtUsd(h.entry)}</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-text-primary">{fmtUsd(h.close ?? h.exit)}</td>
                    <td className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${pnlCls(h.pnl)}`}>
                      {fmtUsd(h.pnl, { signed: true })}
                      {h.pnl_pct !== undefined && <span className="text-[10px] ml-1 opacity-75">({fmtPct(h.pnl_pct, 2, true)})</span>}
                    </td>
                    <td className="py-2.5 pl-2 text-right text-text-muted font-mono">
                      {h.closed_at ? new Date(Number(h.closed_at) * 1000).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
