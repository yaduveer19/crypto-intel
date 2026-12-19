'use client'
import React, { useEffect, useState, useCallback } from 'react'
import { Link2 } from 'lucide-react'
import { getOnchain } from '@/lib/api'

const fmtUsd = (n: unknown) => {
  const v = Number(n)
  if (!Number.isFinite(v)) return '$0'
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`
  return `$${v.toFixed(0)}`
}

export default function OnChainPanel() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      setData(await getOnchain())
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const i = setInterval(load, 120000)
    return () => clearInterval(i)
  }, [load])

  const g = data?.global || {}
  const net = data?.network || {}
  const flow = data?.exchange_flow || {}
  const stables = data?.stablecoins || {}
  const buyUsd = Number(flow.whale_buy_usd) || 0
  const sellUsd = Number(flow.whale_sell_usd) || 0
  const flowTotal = buyUsd + sellUsd || 1

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Link2 className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">On-Chain Intelligence</h3>
        </div>
        <div className="flex items-center gap-2 font-mono">
          {data?.regime && (
            <span
              className={`text-[9px] font-semibold px-2 py-0.5 rounded border uppercase ${
                data.regime === 'ACCUMULATION'
                  ? 'text-accent-green bg-accent-green/10 border-accent-green/25'
                  : data.regime === 'DISTRIBUTION'
                  ? 'text-accent-red bg-accent-red/10 border-accent-red/25'
                  : 'text-accent-gold bg-accent-gold/10 border-accent-gold/25'
              }`}
            >
              {data.regime}
            </span>
          )}
          <span className="text-[10px] text-text-muted tabular-nums">score {data?.onchain_score ?? '—'}</span>
        </div>
      </div>

      {loading && <div className="h-56 rounded-lg bg-dark-800/60 animate-pulse" />}

      {!loading && data && (
        <>
          <div className="grid grid-cols-3 gap-2 mb-3">
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
              <div className="label-micro text-text-muted">Total MCap</div>
              <div className="text-sm font-bold text-text-primary font-mono tabular-nums mt-0.5">
                {fmtUsd(g.total_mcap_usd)}
              </div>
              <div
                className={`text-[9px] font-mono font-semibold tabular-nums ${
                  (Number(g.mcap_change_24h) || 0) >= 0 ? 'text-accent-green' : 'text-accent-red'
                }`}
              >
                {g.mcap_change_24h != null
                  ? `${Number(g.mcap_change_24h) >= 0 ? '+' : ''}${Number(g.mcap_change_24h).toFixed(2)}%`
                  : '—'}
              </div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
              <div className="label-micro text-text-muted">BTC Dom</div>
              <div className="text-sm font-bold text-accent-gold font-mono tabular-nums mt-0.5">
                {g.btc_dominance != null ? `${Number(g.btc_dominance).toFixed(1)}%` : '—'}
              </div>
              <div className="text-[9px] font-mono text-text-muted tabular-nums">
                ETH {g.eth_dominance != null ? `${Number(g.eth_dominance).toFixed(1)}%` : '—'}
              </div>
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5 text-center">
              <div className="label-micro text-text-muted">24h Volume</div>
              <div className="text-sm font-bold text-text-primary font-mono tabular-nums mt-0.5">
                {fmtUsd(g.total_vol_usd)}
              </div>
              <div className="text-[9px] font-mono text-text-muted tabular-nums">
                {g.active_cryptos ?? '—'} assets
              </div>
            </div>
          </div>

          <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-3 mb-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="label-micro text-text-muted">Whale Tape (spot &ge;$30k)</span>
              <span
                className={`text-[9px] font-mono font-semibold uppercase ${
                  flow.flow_bias === 'ACCUMULATION'
                    ? 'text-accent-green'
                    : flow.flow_bias === 'DISTRIBUTION'
                    ? 'text-accent-red'
                    : 'text-accent-gold'
                }`}
              >
                {flow.flow_bias || 'NEUTRAL'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 h-2 bg-dark-700 rounded overflow-hidden flex">
                <div className="h-full bg-accent-green" style={{ width: `${(buyUsd / flowTotal) * 100}%` }} />
                <div className="h-full bg-accent-red" style={{ width: `${(sellUsd / flowTotal) * 100}%` }} />
              </div>
              <span className="text-[10px] font-mono tabular-nums text-text-muted">
                {flow.whale_count ?? 0} prints
              </span>
            </div>
            <div className="flex justify-between text-[10px] font-mono tabular-nums mt-1.5">
              <span className="text-accent-green">Buy {fmtUsd(buyUsd)}</span>
              <span className={(Number(flow.net_flow_usd) || 0) >= 0 ? 'text-accent-green' : 'text-accent-red'}>
                Net {(Number(flow.net_flow_usd) || 0) >= 0 ? '+' : ''}
                {fmtUsd(flow.net_flow_usd)}
              </span>
              <span className="text-accent-red">Sell {fmtUsd(sellUsd)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5">
              <div className="label-micro text-text-muted mb-1">Stablecoins (Dry Powder)</div>
              <div className="text-sm font-bold text-accent-blue font-mono tabular-nums">
                {fmtUsd(stables.total_usd)}
              </div>
              {stables.top?.slice(0, 3).map((s: any, i: number) => (
                <div key={i} className="flex justify-between text-[9px] font-mono text-text-secondary mt-0.5 tabular-nums">
                  <span>{s.name}</span>
                  <span>{fmtUsd(s.supply)}</span>
                </div>
              ))}
            </div>
            <div className="bg-dark-850/80 border border-white/[0.05] rounded-lg p-2.5">
              <div className="label-micro text-text-muted mb-1">BTC Network</div>
              <div className="space-y-0.5 text-[10px] font-mono tabular-nums">
                <div className="flex justify-between text-text-secondary">
                  <span>Hash rate</span>
                  <span className="text-text-primary">
                    {net.hash_rate_ehs != null
                      ? `${net.hash_rate_ehs} EH/s`
                      : net.hash_rate_ths != null
                      ? `${net.hash_rate_ths} TH/s`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between text-text-secondary">
                  <span>TX 24h</span>
                  <span className="text-text-primary">{Number(net.tx_24h || 0).toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-text-secondary">
                  <span>Mempool</span>
                  <span className="text-text-primary">{Number(net.mempool_tx || 0).toLocaleString()}</span>
                </div>
              </div>
            </div>
          </div>

          <p className="text-[9px] font-mono text-text-muted mt-2.5">
            Sources: blockchain.info · CoinGecko · DefiLlama · Binance
          </p>
        </>
      )}
    </div>
  )
}
