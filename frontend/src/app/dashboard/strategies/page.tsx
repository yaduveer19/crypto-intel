'use client'
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  Play,
  RefreshCw,
  Sliders,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useAuth } from '@/context/AuthContext'
import {
  compileStrategy,
  configureStrategy,
  getMyStrategies,
  getStrategies,
  getStrategyTemplates,
  runAllStrategies,
  runBacktest,
} from '@/lib/api'

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const LAB_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT']
const LAB_TFS = ['15m', '1h', '4h', '1d']

const opLabel: Record<string, string> = {
  gt: '>',
  lt: '<',
  gt_eq: '>=',
  lt_eq: '<=',
  cross_above: 'crosses above',
  cross_below: 'crosses below',
  gt_ema: '> EMA',
  lt_ema: '< EMA',
}

const ruleText = (r: any) => {
  const ind = `${r.ind}${r.period ? `(${r.period})` : ''}`
  if (r.op === 'gt_ema' || r.op === 'lt_ema') return `${ind} ${opLabel[r.op]} EMA${r.val}`
  return `${ind} ${opLabel[r.op] || r.op} ${r.val}`
}

const fmtParamKey = (k: string) => k.replace(/_/g, ' ')
const fmtParamVal = (v: unknown): string => {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'boolean') return v ? 'ON' : 'OFF'
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([ck, cv]) => `${ck}: ${String(cv)}`)
      .join(' · ')
  }
  return String(v)
}

const fmtUsd = (p?: number | null): string => {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '—'
  const n = Number(p)
  const abs = Math.abs(n)
  const dp = abs > 0 && abs < 10 ? 4 : 2
  return `${n < 0 ? '-' : ''}$${abs.toLocaleString(undefined, { maximumFractionDigits: dp })}`
}

const fmtSignedPct = (v?: number | null, dp = 2): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  return `${n > 0 ? '+' : ''}${n.toFixed(dp)}%`
}

const fmtMetric = (v?: number | null, dp = 2): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  return Number(v).toFixed(dp)
}

const BacktestTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-dark-900/95 border border-accent-gold/30 rounded-lg px-3 py-2 text-xs shadow-xl backdrop-blur">
      <div className="text-text-muted font-mono mb-1">{label}</div>
      {payload.map((entry: any, i: number) => (
        <div key={i} className="flex items-center justify-between gap-4 font-mono tabular-nums">
          <span className="text-text-secondary">{entry.name}</span>
          <span style={{ color: entry.color }} className="font-semibold">
            {entry.dataKey === 'dd_pct'
              ? `${Number(entry.value).toFixed(2)}%`
              : fmtUsd(entry.value)}
          </span>
        </div>
      ))}
    </div>
  )
}

interface Strategy {
  key: string
  name: string
  description: string
  default_params: Record<string, any>
}

interface UserStrat {
  id: number
  strategy_key: string
  name: string
  description: string
  symbol: string
  is_enabled: boolean
  params: Record<string, any>
}

export default function StrategiesPage() {
  const { token } = useAuth()
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const [userStrats, setUserStrats] = useState<UserStrat[]>([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')
  const [configuring, setConfiguring] = useState<string | null>(null)
  const [runningAll, setRunningAll] = useState(false)
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // Strategy Lab
  const [labText, setLabText] = useState('')
  const [labRules, setLabRules] = useState<any>(null)
  const [labMeta, setLabMeta] = useState<{ source?: string; name?: string }>({})
  const [labSymbol, setLabSymbol] = useState('BTCUSDT')
  const [labTf, setLabTf] = useState('1h')
  const [feeBps, setFeeBps] = useState('5')
  const [slippageBps, setSlippageBps] = useState('2')
  const [templates, setTemplates] = useState<any[]>([])
  const [templatesErr, setTemplatesErr] = useState('')
  const [bt, setBt] = useState<any>(null)
  const [labBusy, setLabBusy] = useState(false)
  const [labNotice, setLabNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const fetchData = useCallback(async () => {
    setLoadErr('')
    try {
      const [s, u] = await Promise.all([
        getStrategies(token),
        getMyStrategies(token),
      ])
      setStrategies(Array.isArray(s) ? s : [])
      setUserStrats(Array.isArray(u) ? u : [])
    } catch (e: any) {
      setLoadErr(`Failed to load strategies: ${e?.message || 'backend unreachable'}`)
    }
    setLoading(false)
  }, [token])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  useEffect(() => {
    getStrategyTemplates()
      .then((d) => {
        setTemplates(Array.isArray(d?.templates) ? d.templates : [])
        setTemplatesErr('')
      })
      .catch((e: any) => {
        setTemplatesErr(`Could not load templates: ${e?.message || 'unavailable'}`)
      })
  }, [])

  const configure = async (strategyKey: string, symbol: string, enabled: boolean) => {
    setConfiguring(`${strategyKey}:${symbol}`)
    setMsg(null)
    try {
      const d = await configureStrategy(strategyKey, symbol, enabled, token)
      setMsg({ type: 'ok', text: d?.message || `${strategyKey} ${enabled ? 'enabled' : 'disabled'} on ${symbol}` })
      await fetchData()
    } catch (e: any) {
      setMsg({ type: 'err', text: `Configure failed: ${e?.message || 'unknown error'}` })
    }
    setConfiguring(null)
  }

  const runAll = async () => {
    setRunningAll(true)
    setMsg(null)
    try {
      const d = await runAllStrategies(token)
      setMsg({ type: 'ok', text: `${d?.signals_generated ?? 0} signal(s) generated across active strategies.` })
      await fetchData()
    } catch (e: any) {
      setMsg({ type: 'err', text: `Run-all failed: ${e?.message || 'unknown error'}` })
    }
    setRunningAll(false)
  }

  const isEnabled = (key: string, sym: string) =>
    userStrats.some((u) => u.strategy_key === key && u.symbol === sym && u.is_enabled)

  const doBacktest = async (rules: any, meta: { source?: string; name?: string }) => {
    const feeVal = parseFloat(feeBps)
    const slipVal = parseFloat(slippageBps)
    if (!Number.isFinite(feeVal) || feeVal < 0 || !Number.isFinite(slipVal) || slipVal < 0) {
      setLabNotice({ type: 'err', text: 'Fee and slippage (bps) must be valid non-negative numbers.' })
      return
    }
    setLabBusy(true)
    setLabNotice(null)
    setBt(null)
    try {
      const merged = { ...rules, tf: labTf }
      const r = await runBacktest(labSymbol, merged, 400, {
        fee_bps: feeVal,
        slippage_bps: slipVal,
      })
      if (r?.error) {
        setLabNotice({ type: 'err', text: String(r.error) })
        setLabRules(merged)
        setLabMeta(meta)
        setLabBusy(false)
        return
      }
      setLabRules(merged)
      setLabMeta(meta)
      setBt(r)
      const s = r?.stats || {}
      setLabNotice({
        type: 'ok',
        text: `Backtest complete: ${s.trades ?? 0} trades · ${s.win_rate ?? 0}% win · Net ${fmtSignedPct(s.net_pnl_pct)} (fee ${feeVal} bps, slip ${slipVal} bps)`,
      })
    } catch (e: any) {
      setLabNotice({ type: 'err', text: `Backtest failed: ${e?.message || 'unknown error'}` })
    }
    setLabBusy(false)
  }

  const doCompile = async () => {
    if (!labText.trim()) {
      setLabNotice({ type: 'err', text: 'Describe your strategy in plain English first.' })
      return
    }
    setLabBusy(true)
    setLabNotice(null)
    try {
      const r = await compileStrategy(labText)
      if (!r?.rules?.entry?.length) {
        setLabNotice({
          type: 'err',
          text: 'Could not extract entry rules — try specifying indicator conditions (e.g. "RSI below 30").',
        })
        setLabBusy(false)
        return
      }
      await doBacktest(r.rules, { source: r.source })
    } catch (e: any) {
      setLabNotice({ type: 'err', text: `Compile failed: ${e?.message || 'unknown error'}` })
      setLabBusy(false)
    }
  }

  const useTemplate = async (t: any) => {
    setLabText(t.description || t.name || '')
    if (t.rules) await doBacktest(t.rules, { source: 'template', name: t.name })
  }

  const chartData = useMemo(() => {
    const eq = Array.isArray(bt?.equity_curve) ? bt.equity_curve : []
    const bh = Array.isArray(bt?.buy_hold_curve) ? bt.buy_hold_curve : []
    const dd = Array.isArray(bt?.drawdown_curve) ? bt.drawdown_curve : []
    const bhByT = new Map<number, number>()
    const ddByT = new Map<number, number>()
    bh.forEach((pt: any) => bhByT.set(Number(pt.t), Number(pt.equity)))
    dd.forEach((pt: any) => ddByT.set(Number(pt.t), Number(pt.dd_pct)))

    return eq.map((pt: any, i: number) => {
      const t = Number(pt.t)
      const label = Number.isFinite(t) && t > 0
        ? new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : `#${i + 1}`
      return {
        label,
        equity: Number(pt.equity),
        buy_hold: bhByT.has(t) ? bhByT.get(t) : (bh[i]?.equity != null ? Number(bh[i].equity) : null),
        dd_pct: ddByT.has(t) ? ddByT.get(t) : (dd[i]?.dd_pct != null ? Number(dd[i].dd_pct) : 0),
      }
    })
  }, [bt])

  const netCls = (n: number) => (n >= 0 ? 'text-accent-green' : 'text-accent-red')
  const stats = bt?.stats
  const isProfitable = (Number(stats?.net_pnl_pct) || 0) >= 0
  const capital = Number(bt?.capital) || 10000

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-9 w-64 bg-dark-700/80 rounded-lg animate-pulse" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-32 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label-micro text-accent-gold mb-1.5">Automation &amp; Quantitative Validation</div>
          <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Trading Strategies</h1>
          <p className="text-text-secondary text-xs mt-0.5">Configure live signal runners or validate custom rules in the Strategy Lab</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchData}
            aria-label="Reload strategies"
            className="bg-dark-850 border border-white/[0.08] text-text-secondary hover:text-accent-gold p-2 rounded-lg transition"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={runAll}
            disabled={runningAll}
            className="flex items-center gap-1.5 bg-accent-gold/18 text-accent-gold border border-accent-gold/35 px-4 py-2 rounded-lg text-xs font-semibold hover:bg-accent-gold/28 transition disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{runningAll ? 'Running...' : 'Run All Strategies'}</span>
          </button>
        </div>
      </div>

      {loadErr && (
        <div className="flex items-center gap-2.5 bg-accent-red/10 border border-accent-red/30 text-accent-red rounded-lg px-4 py-2.5 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadErr}</span>
        </div>
      )}
      {msg && (
        <div
          className={`flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs border ${
            msg.type === 'ok'
              ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
              : 'bg-accent-red/10 border-accent-red/30 text-accent-red'
          }`}
        >
          {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Strategy Cards */}
      <div className="grid gap-4">
        {strategies.map((strat) => {
          const paramEntries = strat.default_params && typeof strat.default_params === 'object'
            ? Object.entries(strat.default_params)
            : []
          return (
            <div key={strat.key} className="glass lift rounded-xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-text-primary font-semibold text-base">{strat.name}</h3>
                  <p className="text-text-secondary text-xs mt-0.5">{strat.description}</p>
                </div>
                <span className="label-micro px-2 py-1 rounded bg-dark-850 border border-white/[0.06] text-text-muted font-mono">
                  {strat.key}
                </span>
              </div>

              {/* Formatted key/value chips */}
              {paramEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mb-4">
                  <Sliders className="w-3 h-3 text-text-muted mr-0.5" />
                  {paramEntries.map(([k, v]) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1.5 bg-dark-850 border border-white/[0.07] rounded-md px-2 py-0.5 text-[11px] font-mono tabular-nums"
                    >
                      <span className="text-text-muted uppercase text-[10px]">{fmtParamKey(k)}</span>
                      <span className="text-accent-gold font-medium">{fmtParamVal(v)}</span>
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                {SYMBOLS.map((sym) => {
                  const enabled = isEnabled(strat.key, sym)
                  const busyKey = `${strat.key}:${sym}`
                  return (
                    <button
                      key={sym}
                      onClick={() => configure(strat.key, sym, !enabled)}
                      disabled={configuring === busyKey}
                      className={`p-3 rounded-lg border text-xs font-mono font-medium transition disabled:opacity-50 ${
                        enabled
                          ? 'bg-accent-green/12 text-accent-green border-accent-green/35'
                          : 'bg-dark-850 text-text-secondary border-white/[0.07] hover:text-text-primary hover:border-white/[0.14]'
                      }`}
                    >
                      <div>{sym.replace('USDT', '')}/USDT</div>
                      <div className="text-[10px] mt-1 font-sans">
                        {configuring === busyKey ? 'Updating...' : enabled ? 'Active' : 'Enable'}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {strategies.length === 0 && !loadErr && (
          <div className="glass rounded-xl p-8 text-center text-xs text-text-muted">
            No strategies returned from the server.
          </div>
        )}
      </div>

      {/* Strategy Lab */}
      <div className="glass rounded-xl p-6 hairline-gold">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div className="flex items-start gap-2.5">
            <FlaskConical className="w-5 h-5 text-accent-gold shrink-0 mt-0.5" />
            <div>
              <h2 className="text-text-primary font-display font-semibold text-lg leading-tight">Strategy Lab</h2>
              <p className="text-text-secondary text-xs mt-0.5">
                Compile plain-English rules and backtest with realistic fee &amp; slippage assumptions
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label-micro text-text-muted block mb-1">Symbol</label>
              <select
                value={labSymbol}
                onChange={(e) => setLabSymbol(e.target.value)}
                className="bg-dark-850 text-text-primary rounded-lg px-3 py-1.5 border border-white/[0.09] text-xs font-mono focus:outline-none focus:border-accent-gold/50"
              >
                {LAB_SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label className="label-micro text-text-muted block mb-1">TF</label>
              <select
                value={labTf}
                onChange={(e) => setLabTf(e.target.value)}
                className="bg-dark-850 text-text-primary rounded-lg px-2.5 py-1.5 border border-white/[0.09] text-xs font-mono focus:outline-none focus:border-accent-gold/50"
              >
                {LAB_TFS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="bt-fee-bps" className="label-micro text-text-muted block mb-1">Fee (bps)</label>
              <input
                id="bt-fee-bps"
                type="number"
                min="0"
                step="0.5"
                value={feeBps}
                onChange={(e) => setFeeBps(e.target.value)}
                className="w-20 bg-dark-850 text-text-primary rounded-lg px-2.5 py-1.5 border border-white/[0.09] text-xs font-mono tabular-nums focus:outline-none focus:border-accent-gold/50"
              />
            </div>
            <div>
              <label htmlFor="bt-slip-bps" className="label-micro text-text-muted block mb-1">Slip (bps)</label>
              <input
                id="bt-slip-bps"
                type="number"
                min="0"
                step="0.5"
                value={slippageBps}
                onChange={(e) => setSlippageBps(e.target.value)}
                className="w-20 bg-dark-850 text-text-primary rounded-lg px-2.5 py-1.5 border border-white/[0.09] text-xs font-mono tabular-nums focus:outline-none focus:border-accent-gold/50"
              />
            </div>
          </div>
        </div>

        {/* Templates */}
        {templatesErr && (
          <div className="text-xs text-accent-red mb-3 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{templatesErr}</span>
          </div>
        )}
        <div className="flex flex-wrap gap-2 mb-3">
          {templates.map((t) => (
            <button
              key={t.key}
              onClick={() => useTemplate(t)}
              disabled={labBusy}
              className="bg-dark-850 hover:bg-dark-700 text-text-secondary hover:text-accent-gold px-3 py-1.5 rounded-lg text-xs border border-white/[0.08] hover:border-accent-gold/30 transition disabled:opacity-40"
            >
              {t.name}
            </button>
          ))}
        </div>

        <textarea
          value={labText}
          onChange={(e) => setLabText(e.target.value)}
          rows={3}
          placeholder='e.g. "Buy BTC on the 4h when RSI drops below 30 and price holds the 200 EMA, target 3%, stop 2%"'
          className="w-full bg-dark-850 text-text-primary rounded-lg px-4 py-3 border border-white/[0.09] text-xs font-mono focus:outline-none focus:border-accent-gold/50 placeholder:text-text-muted resize-y"
        />

        <div className="flex flex-wrap items-center gap-3 mt-3">
          <button
            onClick={doCompile}
            disabled={labBusy}
            className="flex items-center gap-1.5 bg-accent-gold/18 text-accent-gold border border-accent-gold/35 hover:bg-accent-gold/28 px-5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-40"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{labBusy ? 'Running Backtest...' : 'Compile & Backtest'}</span>
          </button>
          {labRules && !labBusy && (
            <button
              onClick={() => doBacktest(labRules, labMeta)}
              className="flex items-center gap-1.5 bg-dark-850 text-text-secondary hover:text-text-primary px-4 py-2 rounded-lg text-xs border border-white/[0.09] transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-run Backtest</span>
            </button>
          )}
        </div>

        {labNotice && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs border font-mono tabular-nums ${
              labNotice.type === 'ok'
                ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
                : 'bg-accent-red/10 border-accent-red/30 text-accent-red'
            }`}
          >
            {labNotice.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
            <span>{labNotice.text}</span>
          </div>
        )}

        {/* Compiled Rules */}
        {labRules && (
          <div className="mt-4 bg-dark-850/75 rounded-lg p-4 border border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2 mb-2.5 text-xs">
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold border ${
                  labMeta.source === 'llm'
                    ? 'bg-accent-green/12 text-accent-green border-accent-green/30'
                    : labMeta.source === 'template'
                    ? 'bg-accent-gold/12 text-accent-gold border-accent-gold/30'
                    : 'bg-accent-yellow/12 text-accent-yellow border-accent-yellow/30'
                }`}
              >
                {labMeta.source === 'llm'
                  ? 'LLM COMPILED'
                  : labMeta.source === 'template'
                  ? `TEMPLATE: ${labMeta.name}`
                  : 'KEYWORD COMPILER'}
              </span>
              <span className="text-text-secondary font-mono tabular-nums text-[11px]">
                {labRules.tf} · {String(labRules.side || 'long').toUpperCase()} · SL {labRules.sl_pct}% · TP {labRules.tp_pct}% · max {labRules.max_bars} bars
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {(labRules.entry || []).map((r: any, i: number) => (
                <span key={`e${i}`} className="bg-accent-green/10 border border-accent-green/25 text-accent-green text-[11px] font-mono px-2 py-1 rounded">
                  IF {ruleText(r)}
                </span>
              ))}
              {(labRules.exit || []).map((r: any, i: number) => (
                <span key={`x${i}`} className="bg-accent-red/10 border border-accent-red/25 text-accent-red text-[11px] font-mono px-2 py-1 rounded">
                  EXIT {ruleText(r)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Backtest Results */}
        {stats && (
          <div className="mt-5 space-y-4">
            {/* Primary Stats Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {[
                { label: 'Trades', value: String(stats.trades ?? 0), cls: 'text-text-primary' },
                { label: 'Win Rate', value: `${stats.win_rate ?? 0}%`, cls: 'text-text-primary' },
                { label: 'Net PnL', value: fmtSignedPct(stats.net_pnl_pct), cls: netCls(Number(stats.net_pnl_pct) || 0) },
                {
                  label: 'Profit Factor',
                  value: stats.profit_factor_infinite ? '∞' : stats.profit_factor != null ? String(stats.profit_factor) : '—',
                  cls: 'text-text-primary',
                },
                { label: 'Max DD', value: `-${stats.max_drawdown_pct ?? 0}%`, cls: 'text-accent-red' },
                { label: 'Buy & Hold', value: fmtSignedPct(stats.buy_hold_pct), cls: netCls(Number(stats.buy_hold_pct) || 0) },
                { label: 'Final Equity', value: fmtUsd(stats.final_equity), cls: 'text-accent-gold' },
              ].map((k) => (
                <div key={k.label} className="bg-dark-850/80 border border-white/[0.06] rounded-lg px-3 py-2.5">
                  <div className="label-micro text-text-muted mb-1">{k.label}</div>
                  <div className={`text-sm font-bold font-mono tabular-nums ${k.cls}`}>{k.value}</div>
                </div>
              ))}
            </div>

            {/* Institutional Stats Grid */}
            <div>
              <div className="label-micro text-text-muted mb-2">Institutional Risk-Adjusted Metrics</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                {[
                  { label: 'Sharpe', value: fmtMetric(stats.sharpe, 2), cls: Number(stats.sharpe) >= 0 ? 'text-accent-green' : 'text-accent-red' },
                  { label: 'Sortino', value: fmtMetric(stats.sortino, 2), cls: Number(stats.sortino) >= 0 ? 'text-accent-green' : 'text-accent-red' },
                  { label: 'Calmar', value: fmtMetric(stats.calmar, 2), cls: Number(stats.calmar) >= 0 ? 'text-accent-green' : 'text-accent-red' },
                  { label: 'Expectancy %', value: fmtSignedPct(stats.expectancy_pct, 2), cls: netCls(Number(stats.expectancy_pct) || 0) },
                  {
                    label: 'Kelly %',
                    value: stats.kelly_fraction != null ? `${(Number(stats.kelly_fraction) * 100).toFixed(1)}%` : '—',
                    cls: 'text-accent-gold',
                  },
                  {
                    label: 'Avg Win / Loss',
                    value: `${stats.avg_win_pct != null ? `+${Number(stats.avg_win_pct).toFixed(2)}` : '—'} / ${stats.avg_loss_pct != null ? Number(stats.avg_loss_pct).toFixed(2) : '—'}%`,
                    cls: 'text-text-primary',
                  },
                  { label: 'Max Consec Loss', value: String(stats.max_consecutive_losses ?? 0), cls: 'text-accent-red' },
                  {
                    label: 'Exposure %',
                    value: stats.exposure_pct != null ? `${Number(stats.exposure_pct).toFixed(1)}%` : '—',
                    cls: 'text-text-secondary',
                  },
                ].map((k) => (
                  <div key={k.label} className="bg-dark-850/60 border border-white/[0.05] rounded-lg px-2.5 py-2">
                    <div className="label-micro text-text-muted mb-1">{k.label}</div>
                    <div className={`text-xs font-bold font-mono tabular-nums ${k.cls}`}>{k.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive Recharts: Equity + Buy & Hold Overlay + Drawdown Sub-Chart */}
            {chartData.length > 1 && (
              <div className="bg-dark-850/60 rounded-xl p-4 border border-white/[0.07] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-text-primary">
                    Equity Curve vs Buy &amp; Hold ({chartData.length} points · {fmtUsd(capital)} start)
                  </div>
                  <div className="flex items-center gap-4 text-[10px] font-mono text-text-muted">
                    <span className="flex items-center gap-1.5">
                      <span className={`w-2.5 h-0.5 ${isProfitable ? 'bg-accent-green' : 'bg-accent-red'}`} />
                      Strategy
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-0.5 border-t border-dashed border-accent-gold" />
                      Buy &amp; Hold
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2 bg-accent-red/30 rounded-sm" />
                      Drawdown %
                    </span>
                  </div>
                </div>

                {/* Main Equity Chart */}
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} syncId="bt-curve" margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="btEqFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={isProfitable ? '#35d99a' : '#f4586f'} stopOpacity={0.22} />
                          <stop offset="95%" stopColor={isProfitable ? '#35d99a' : '#f4586f'} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} minTickGap={36} />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                        width={66}
                      />
                      <Tooltip content={<BacktestTooltip />} />
                      <ReferenceLine y={capital} stroke="rgba(255,255,255,0.18)" strokeDasharray="4 4" />
                      <Area
                        type="monotone"
                        dataKey="equity"
                        name="Strategy"
                        stroke={isProfitable ? '#35d99a' : '#f4586f'}
                        strokeWidth={2}
                        fill="url(#btEqFill)"
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="buy_hold"
                        name="Buy & Hold"
                        stroke="#d9a84e"
                        strokeWidth={1.5}
                        strokeDasharray="5 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                {/* Drawdown Sub-Chart */}
                <div className="h-24 pt-2 border-t border-white/[0.05]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} syncId="bt-curve" margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="btDdFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#f4586f" stopOpacity={0.05} />
                          <stop offset="95%" stopColor="#f4586f" stopOpacity={0.32} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="label" hide />
                      <YAxis
                        tick={{ fill: '#5d6779', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `${v}%`}
                        width={66}
                      />
                      <Tooltip content={<BacktestTooltip />} />
                      <ReferenceLine y={0} stroke="rgba(255,255,255,0.12)" />
                      <Area
                        type="monotone"
                        dataKey="dd_pct"
                        name="Drawdown"
                        stroke="#f4586f"
                        strokeWidth={1.2}
                        fill="url(#btDdFill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Trades Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="label-micro text-text-muted border-b border-white/[0.07]">
                    <th className="text-left py-2.5 pr-3">Entry Time</th>
                    <th className="text-right py-2.5 px-2">Entry Px</th>
                    <th className="text-right py-2.5 px-2">Exit Px</th>
                    <th className="text-right py-2.5 px-2">PnL %</th>
                    <th className="text-right py-2.5 px-2">Bars</th>
                    <th className="text-right py-2.5 pl-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {(bt.trades || []).slice(-15).map((t: any, i: number) => (
                    <tr key={i} className="border-b border-white/[0.045] hover:bg-white/[0.02] transition">
                      <td className="py-2 pr-3 font-mono text-text-secondary">
                        {new Date(Number(t.entry_time) * 1000).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-text-primary">{fmtUsd(t.entry_price)}</td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-text-primary">{fmtUsd(t.exit_price)}</td>
                      <td className={`py-2 px-2 text-right font-mono tabular-nums font-semibold ${netCls(Number(t.pnl_pct) || 0)}`}>
                        {fmtSignedPct(t.pnl_pct, 2)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-text-secondary">{t.bars}</td>
                      <td className={`py-2 pl-2 text-right font-mono text-[10px] font-semibold ${
                        t.reason === 'TARGET' ? 'text-accent-green' : t.reason === 'STOP' ? 'text-accent-red' : 'text-accent-gold'
                      }`}>
                        {t.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(bt.trades || []).length === 0 && (
                <p className="text-text-muted text-xs mt-3">
                  No trades fired — entry rules never triggered in this window. Loosen conditions or widen the timeframe.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
