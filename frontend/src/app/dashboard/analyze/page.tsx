'use client'
import React, { useEffect, useState, useCallback, useMemo } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Gauge,
  Minus,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { getAnalyze, getQuantRegime, paperOpen, type QuantRegimeResponse } from '@/lib/api'

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const TIMEFRAMES = ['15m', '1h', '4h', '1d']
const SIZE_PRESETS = [250, 500, 1000, 2500]

const fmtUsd = (p?: number | null, dp?: number): string => {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '—'
  const n = Number(p)
  const abs = Math.abs(n)
  const maxDp = dp ?? (abs > 0 && abs < 10 ? 4 : 2)
  const minDp = abs >= 1000 ? 0 : Math.min(2, maxDp)
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: minDp,
    maximumFractionDigits: maxDp,
  })
  return `${n < 0 ? '-' : ''}$${formatted}`
}

const fmtPct = (v?: number | null, dp = 1, signed = false): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  const n = Number(v)
  return `${signed && n > 0 ? '+' : ''}${n.toFixed(dp)}%`
}

const fmtNum = (v?: number | null, dp = 2): string => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—'
  return Number(v).toFixed(dp)
}

const computeRR = (
  dir: string,
  entry?: number | null,
  stop?: number | null,
  target?: number | null
): number | null => {
  if (
    entry === null || entry === undefined ||
    stop === null || stop === undefined ||
    target === null || target === undefined
  ) return null
  const e = Number(entry)
  const s = Number(stop)
  const t = Number(target)
  if (!Number.isFinite(e) || !Number.isFinite(s) || !Number.isFinite(t) || e <= 0) return null
  const risk = dir === 'SHORT' ? s - e : e - s
  const reward = dir === 'SHORT' ? e - t : t - e
  if (risk <= 0 || reward <= 0) return null
  return reward / risk
}

const dirStyle: Record<string, { badge: string; text: string; ring: string; bar: string }> = {
  LONG: {
    badge: 'bg-accent-green/12 text-accent-green border-accent-green/35',
    text: 'text-accent-green',
    ring: 'border-accent-green/25 hairline-gold',
    bar: 'bg-accent-green',
  },
  SHORT: {
    badge: 'bg-accent-red/12 text-accent-red border-accent-red/35',
    text: 'text-accent-red',
    ring: 'border-accent-red/25 hairline-gold',
    bar: 'bg-accent-red',
  },
  WAIT: {
    badge: 'bg-accent-gold/12 text-accent-gold border-accent-gold/35',
    text: 'text-accent-gold',
    ring: 'border-white/[0.08]',
    bar: 'bg-accent-gold',
  },
}

const stateStyle: Record<string, string> = {
  Bullish: 'bg-accent-green/12 text-accent-green border border-accent-green/25',
  Bearish: 'bg-accent-red/12 text-accent-red border border-accent-red/25',
  Neutral: 'bg-accent-gold/12 text-accent-gold border border-accent-gold/25',
}

const laneColors: Record<string, string> = {
  T: 'bg-accent-gold/15 text-accent-gold border border-accent-gold/30',
  F: 'bg-accent-blue/15 text-accent-blue border border-accent-blue/30',
  N: 'bg-accent-yellow/15 text-accent-yellow border border-accent-yellow/30',
  M: 'bg-accent-green/15 text-accent-green border border-accent-green/30',
}

const regimeBadgeClass = (regime?: string | null): string => {
  const r = String(regime || '').toUpperCase()
  if (r.includes('BULL') || r.includes('UP')) return 'bg-accent-green/12 text-accent-green border-accent-green/30'
  if (r.includes('BEAR') || r.includes('DOWN')) return 'bg-accent-red/12 text-accent-red border-accent-red/30'
  return 'bg-accent-gold/12 text-accent-gold border-accent-gold/30'
}

const hurstLabel = (h?: number | null): { text: string; cls: string } => {
  if (h === null || h === undefined || !Number.isFinite(Number(h))) return { text: '—', cls: 'text-text-muted' }
  const n = Number(h)
  if (n > 0.55) return { text: 'Trending', cls: 'text-accent-green' }
  if (n < 0.45) return { text: 'Mean-Rev', cls: 'text-accent-gold' }
  return { text: 'Random Walk', cls: 'text-text-secondary' }
}

export default function AnalyzePage() {
  const [symbol, setSymbol] = useState('BTCUSDT')
  const [tf, setTf] = useState('1h')
  const [data, setData] = useState<any>(null)
  const [regime, setRegime] = useState<QuantRegimeResponse | null>(null)
  const [regimeErr, setRegimeErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [err, setErr] = useState('')
  const [paperSize, setPaperSize] = useState('500')
  const [paperMsg, setPaperMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [openBusy, setOpenBusy] = useState(false)

  const fetchAll = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true)
    const [analyzeRes, regimeRes] = await Promise.allSettled([
      getAnalyze(symbol, tf),
      getQuantRegime(symbol, tf, 200),
    ])

    if (analyzeRes.status === 'fulfilled') {
      setData(analyzeRes.value)
      setErr('')
    } else {
      setErr(`Analyze failed: ${analyzeRes.reason?.message || 'backend unreachable'}`)
    }

    if (regimeRes.status === 'fulfilled' && regimeRes.value) {
      setRegime(regimeRes.value)
      setRegimeErr('')
    } else {
      setRegime(null)
      setRegimeErr(regimeRes.status === 'rejected' ? regimeRes.reason?.message || 'Regime lab unavailable' : 'No regime data')
    }

    setLoading(false)
    setRefreshing(false)
  }, [symbol, tf])

  useEffect(() => {
    setLoading(true)
    fetchAll()
    const id = setInterval(() => fetchAll(false), 60000)
    return () => clearInterval(id)
  }, [fetchAll])

  const v = data?.verdict
  const lanes = Array.isArray(data?.lanes) ? data.lanes : []
  const dir = String(v?.direction || 'WAIT').toUpperCase()
  const st = dirStyle[dir] || dirStyle.WAIT
  const targets: (number | null)[] = Array.isArray(v?.targets) ? v.targets : [null, null]

  const rr1 = useMemo(() => computeRR(dir, v?.entry, v?.stop, targets[0]), [dir, v?.entry, v?.stop, targets])
  const rr2 = useMemo(() => computeRR(dir, v?.entry, v?.stop, targets[1]), [dir, v?.entry, v?.stop, targets])

  const riskPct = useMemo(() => {
    const e = Number(v?.entry)
    const s = Number(v?.stop)
    if (!Number.isFinite(e) || !Number.isFinite(s) || e <= 0) return null
    return Math.abs((e - s) / e) * 100
  }, [v?.entry, v?.stop])

  const openPaper = async () => {
    if (!v || dir === 'WAIT') return
    const amt = parseFloat(paperSize)
    if (!Number.isFinite(amt) || amt <= 0) {
      setPaperMsg({ type: 'err', text: 'Enter a valid positive USD size.' })
      return
    }
    setOpenBusy(true)
    setPaperMsg(null)
    try {
      const side: 'long' | 'short' = dir === 'LONG' ? 'long' : 'short'
      const risk = {
        sl: v.stop != null && Number.isFinite(Number(v.stop)) ? Number(v.stop) : undefined,
        tp1: targets[0] != null && Number.isFinite(Number(targets[0])) ? Number(targets[0]) : undefined,
        tp2: targets[1] != null && Number.isFinite(Number(targets[1])) ? Number(targets[1]) : undefined,
      }
      const r = await paperOpen(symbol, side, amt, risk)
      if (r?.error) {
        setPaperMsg({ type: 'err', text: String(r.error) })
      } else if (r?.position) {
        setPaperMsg({
          type: 'ok',
          text: `Paper ${side.toUpperCase()} opened: ${symbol} ${fmtUsd(amt, 2)} @ ${fmtUsd(r.position.entry)}${risk.sl ? ` · SL ${fmtUsd(risk.sl)}` : ''}${risk.tp1 ? ` · TP1 ${fmtUsd(risk.tp1)}` : ''}`,
        })
      } else {
        setPaperMsg({ type: 'err', text: 'Unexpected response from paper engine.' })
      }
    } catch (e: any) {
      setPaperMsg({ type: 'err', text: e?.message || 'Failed to open paper trade.' })
    }
    setOpenBusy(false)
    setTimeout(() => setPaperMsg(null), 7000)
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="h-9 w-64 bg-dark-700/80 rounded-lg animate-pulse" />
        <div className="h-24 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
        <div className="h-48 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 bg-dark-800/80 rounded-xl animate-pulse border border-white/[0.06]" />
          ))}
        </div>
      </div>
    )
  }

  const hInfo = hurstLabel(regime?.hurst_exponent)
  const DirIcon = dir === 'LONG' ? TrendingUp : dir === 'SHORT' ? TrendingDown : Minus

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label-micro text-accent-gold mb-1.5">Multi-Lane Execution Terminal</div>
          <h1 className="text-2xl font-display font-semibold text-text-primary tracking-tight">Market Analyze</h1>
          <p className="text-text-secondary text-xs mt-0.5">
            4-lane verdict synthesis with real-time regime &amp; volatility diagnostics
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-dark-850 rounded-lg border border-white/[0.07] p-1">
            {SYMBOLS.map((s) => (
              <button
                key={s}
                onClick={() => setSymbol(s)}
                className={`px-3 py-1.5 rounded-md text-xs font-mono font-medium transition ${
                  symbol === s
                    ? 'bg-accent-gold/18 text-accent-gold border border-accent-gold/30'
                    : 'text-text-secondary hover:text-text-primary border border-transparent'
                }`}
              >
                {s.replace('USDT', '')}
              </button>
            ))}
          </div>

          <div className="flex bg-dark-850 rounded-lg border border-white/[0.07] p-1">
            {TIMEFRAMES.map((t) => (
              <button
                key={t}
                onClick={() => setTf(t)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-medium transition ${
                  tf === t
                    ? 'bg-white/[0.09] text-text-primary border border-white/[0.12]'
                    : 'text-text-secondary hover:text-text-primary border border-transparent'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <button
            onClick={() => fetchAll(true)}
            disabled={refreshing}
            aria-label="Refresh analysis"
            className="bg-dark-850 border border-white/[0.07] text-text-secondary hover:text-accent-gold hover:border-accent-gold/30 p-2 rounded-lg transition disabled:opacity-40"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Inline alerts */}
      {err && (
        <div className="flex items-center gap-2.5 bg-accent-red/10 border border-accent-red/30 text-accent-red rounded-lg px-4 py-2.5 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}
      {paperMsg && (
        <div
          className={`flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs font-medium border ${
            paperMsg.type === 'ok'
              ? 'bg-accent-green/10 border-accent-green/30 text-accent-green'
              : 'bg-accent-red/10 border-accent-red/30 text-accent-red'
          }`}
        >
          {paperMsg.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="font-mono tabular-nums">{paperMsg.text}</span>
        </div>
      )}

      {/* Market Regime & Volatility Strip */}
      <div className="glass rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-accent-gold" />
            <span className="label-micro text-text-primary">Market Regime &amp; Volatility Lab</span>
            <span className="text-[10px] font-mono text-text-muted">{symbol} · {tf}</span>
          </div>
          {regime && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[10px] font-mono font-semibold px-2.5 py-0.5 rounded-full border ${regimeBadgeClass(regime.regime)}`}>
                {String(regime.regime || 'UNKNOWN').replace(/_/g, ' ')}
              </span>
              <span className="text-[10px] font-mono font-medium px-2.5 py-0.5 rounded-full bg-dark-700 text-text-secondary border border-white/[0.08]">
                VOL: {String(regime.vol_regime || '—').replace(/_/g, ' ')}
              </span>
            </div>
          )}
        </div>

        {regime ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">Hurst</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">
                {fmtNum(regime.hurst_exponent, 3)}
              </div>
              <div className={`text-[10px] font-medium ${hInfo.cls}`}>{hInfo.text}</div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">RV Close</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">
                {fmtPct(regime.rv_close_pct, 1)}
              </div>
              <div className="text-[10px] text-text-muted">ann. %</div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">RV Parkinson</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">
                {fmtPct(regime.rv_parkinson_pct, 1)}
              </div>
              <div className="text-[10px] text-text-muted">H-L range</div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">RV Garman-K</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">
                {fmtPct(regime.rv_garman_klass_pct, 1)}
              </div>
              <div className="text-[10px] text-text-muted">OHLC</div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">RV Yang-Z</div>
              <div className="text-sm font-mono tabular-nums font-semibold text-text-primary">
                {fmtPct(regime.rv_yang_zhang_pct, 1)}
              </div>
              <div className="text-[10px] text-text-muted">drift-adj</div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">ADX (14)</div>
              <div className={`text-sm font-mono tabular-nums font-semibold ${
                Number(regime.adx_14) >= 25 ? 'text-accent-green' : 'text-text-primary'
              }`}>
                {fmtNum(regime.adx_14, 1)}
              </div>
              <div className="text-[10px] text-text-muted">
                {Number(regime.adx_14) >= 25 ? 'Strong trend' : 'Weak trend'}
              </div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg px-3 py-2">
              <div className="label-micro text-text-muted mb-1">BB Squeeze</div>
              <div className={`text-sm font-mono tabular-nums font-semibold ${
                Number(regime.bb_squeeze_percentile) <= 25 ? 'text-accent-gold' : 'text-text-primary'
              }`}>
                {fmtPct(regime.bb_squeeze_percentile, 0)}
              </div>
              <div className="text-[10px] text-text-muted">
                Z-EMA50: <span className="font-mono">{fmtNum(regime.zscore_ema50, 2)}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-text-muted flex items-center gap-2 py-1">
            <Activity className="w-3.5 h-3.5" />
            <span>{regimeErr || 'Waiting for regime & volatility feed...'}</span>
          </div>
        )}
      </div>

      {/* Verdict Hero */}
      {v && (
        <div className={`glass rounded-xl p-6 border ${st.ring}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className={`flex items-center gap-2 text-2xl font-display font-bold px-5 py-3 rounded-xl border ${st.badge}`}>
                <DirIcon className="w-6 h-6" />
                <span>{dir}</span>
              </div>
              <div>
                <div className="label-micro mb-1">Conviction</div>
                <div className={`text-2xl font-mono tabular-nums font-bold ${st.text}`}>{v.conviction ?? 0}%</div>
                <div className="text-text-secondary text-xs mt-1 font-mono tabular-nums">
                  {v.agreement || '—'} ·{' '}
                  <span className="text-accent-green font-semibold">{v.bulls ?? 0}B</span>
                  <span className="text-text-muted mx-1">/</span>
                  <span className="text-accent-red font-semibold">{v.bears ?? 0}S</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-6">
              <div className="text-right">
                <div className="label-micro mb-1">Risk : Reward</div>
                <div className="text-xl font-mono tabular-nums font-bold text-accent-gold">
                  {rr1 !== null ? `1 : ${rr1.toFixed(2)}` : '—'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-text-muted mt-0.5">
                  {rr2 !== null ? `TP2 1:${rr2.toFixed(2)}` : 'TP1 basis'}
                  {riskPct !== null ? ` · Risk ${riskPct.toFixed(2)}%` : ''}
                </div>
              </div>
              <div className="text-right pl-6 border-l border-white/[0.065]">
                <div className="label-micro mb-1">Spot / Mark</div>
                <div className="text-xl font-mono tabular-nums font-bold text-text-primary">{fmtUsd(data.price)}</div>
                <div className="text-text-muted text-[11px] font-mono tabular-nums mt-0.5">
                  ATR {fmtUsd(data.atr)}{data.mode ? ` · ${data.mode}` : ''}
                </div>
              </div>
            </div>
          </div>

          {/* Conviction bar */}
          <div className="mt-5 h-1.5 bg-dark-700 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${st.bar}`}
              style={{ width: `${Math.max(2, Math.min(100, Number(v.conviction) || 0))}%` }}
            />
          </div>

          {/* Execution Levels */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-5">
            {[
              { label: 'Entry', value: fmtUsd(v.entry), cls: 'text-text-primary', icon: ArrowUpRight },
              { label: 'Stop Loss', value: fmtUsd(v.stop), cls: 'text-accent-red', icon: ShieldAlert },
              { label: 'Target 1', value: fmtUsd(targets[0]), cls: 'text-accent-green', icon: Target },
              { label: 'Target 2', value: fmtUsd(targets[1]), cls: 'text-accent-blue', icon: Target },
              { label: 'R:R (TP1 / TP2)', value: rr1 !== null ? `${rr1.toFixed(2)}R${rr2 !== null ? ` / ${rr2.toFixed(2)}R` : ''}` : '—', cls: 'text-accent-gold', icon: Gauge },
              { label: 'ATR (14)', value: fmtUsd(data.atr), cls: 'text-text-secondary', icon: Activity },
            ].map((x) => {
              const Icon = x.icon
              return (
                <div key={x.label} className="bg-dark-850/80 border border-white/[0.06] rounded-lg px-3 py-2.5">
                  <div className="flex items-center gap-1 label-micro text-text-muted mb-1">
                    <Icon className="w-3 h-3" />
                    <span>{x.label}</span>
                  </div>
                  <div className={`text-sm font-mono tabular-nums font-semibold ${x.cls}`}>{x.value}</div>
                </div>
              )
            })}
          </div>

          {v.reasoning && (
            <p className="text-text-secondary text-xs leading-relaxed mt-4 border-l-2 border-accent-gold/40 pl-3">
              {v.reasoning}
            </p>
          )}

          {/* Paper Trade Execution Bar */}
          <div className="mt-5 pt-4 border-t border-white/[0.065] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="paper-size-input" className="label-micro text-text-secondary">
                  Size (USD)
                </label>
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-text-muted">$</span>
                  <input
                    id="paper-size-input"
                    type="number"
                    min="1"
                    step="50"
                    inputMode="decimal"
                    value={paperSize}
                    onChange={(e) => setPaperSize(e.target.value)}
                    className="w-28 bg-dark-850 text-text-primary rounded-lg pl-6 pr-2.5 py-2 border border-white/[0.09] text-xs font-mono tabular-nums focus:outline-none focus:border-accent-gold/50"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1">
                {SIZE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    onClick={() => setPaperSize(String(preset))}
                    className={`px-2 py-1 rounded text-[10px] font-mono tabular-nums border transition ${
                      Number(paperSize) === preset
                        ? 'bg-accent-gold/15 text-accent-gold border-accent-gold/35'
                        : 'bg-dark-850 text-text-muted border-white/[0.06] hover:text-text-primary'
                    }`}
                  >
                    ${preset.toLocaleString()}
                  </button>
                ))}
              </div>

              <button
                onClick={openPaper}
                disabled={dir === 'WAIT' || openBusy}
                className={`px-4 py-2 rounded-lg text-xs font-semibold border transition disabled:opacity-40 disabled:cursor-not-allowed ${
                  dir === 'SHORT'
                    ? 'bg-accent-red/15 text-accent-red border-accent-red/35 hover:bg-accent-red/25'
                    : dir === 'LONG'
                    ? 'bg-accent-green/15 text-accent-green border-accent-green/35 hover:bg-accent-green/25'
                    : 'bg-dark-700 text-text-muted border-white/[0.07]'
                }`}
              >
                {openBusy
                  ? 'Executing...'
                  : dir === 'WAIT'
                  ? 'WAIT — No Entry Signal'
                  : `Stage Paper ${dir} · ${fmtUsd(parseFloat(paperSize) || 0, 0)}`}
              </button>
            </div>

            <div className="text-[11px] font-mono text-text-muted">
              Auto-refresh 60s · Updated {data?.updated ? new Date(data.updated * 1000).toLocaleTimeString() : '—'}
            </div>
          </div>
        </div>
      )}

      {/* 4 Lanes Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {lanes.map((l: any, i: number) => {
          const score = Number(l.score) || 0
          const scorePct = Math.max(0, Math.min(100, ((score + 1) / 2) * 100))
          return (
            <div key={l.key || i} className="glass lift rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-3">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-sm font-mono font-bold ${laneColors[l.letter] || 'bg-dark-700 text-text-primary border border-white/[0.08]'}`}>
                    {l.letter || '?'}
                  </div>
                  <div>
                    <div className="text-text-primary font-semibold text-sm">{l.label || l.key}</div>
                    <div className="text-text-muted text-[11px] font-mono">
                      {l.symbol || symbol} · score {score >= 0 ? `+${score.toFixed(2)}` : score.toFixed(2)}
                    </div>
                  </div>
                </div>
                <span className={`text-[11px] px-2.5 py-0.5 rounded-full font-medium ${stateStyle[l.state] || 'bg-dark-700 text-text-secondary border border-white/[0.06]'}`}>
                  {l.state || '—'}
                </span>
              </div>

              {/* Centered score bar: -1 .. 0 .. +1 */}
              <div className="relative h-1.5 bg-dark-700 rounded-full overflow-hidden mb-3.5">
                <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/25 z-10" />
                <div
                  className={`h-full transition-all duration-300 ${
                    l.state === 'Bullish'
                      ? 'bg-accent-green'
                      : l.state === 'Bearish'
                      ? 'bg-accent-red'
                      : 'bg-accent-gold'
                  }`}
                  style={{ width: `${Math.max(3, scorePct)}%` }}
                />
              </div>

              <ul className="space-y-1.5">
                {(l.signals || []).map((s: string, j: number) => (
                  <li key={j} className="text-xs text-text-secondary flex items-start gap-2 leading-relaxed">
                    <ChevronRight className="w-3.5 h-3.5 text-accent-gold/70 shrink-0 mt-0.5" />
                    <span>{s}</span>
                  </li>
                ))}
                {(l.signals || []).length === 0 && (
                  <li className="text-xs text-text-muted">No active signals in this lane.</li>
                )}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
