'use client'
import React from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Loader2, Play, Trophy } from 'lucide-react'
import type { OsArenaBot } from '@/lib/osApi'
import { fmtPct, isFiniteNum } from '@/components/dashboard/format'
import { fmtInr, normalizeWinRatePct } from './osFormat'

interface ArenaPanelProps {
  bots: OsArenaBot[]
  cycles?: number | null
  busy: boolean
  onStepArena: () => void
}

export default function ArenaPanel({ bots, cycles, busy, onStepArena }: ArenaPanelProps) {
  const sorted = [...bots].sort((a, b) => {
    const ar = isFiniteNum(a.rank) ? a.rank : 999
    const br = isFiniteNum(b.rank) ? b.rank : 999
    if (ar !== br) return ar - br
    return (isFiniteNum(b.net_pnl_pct) ? b.net_pnl_pct : -999) - (isFiniteNum(a.net_pnl_pct) ? a.net_pnl_pct : -999)
  })

  const chartData = sorted.map((b) => ({
    name: b.name.replace(/ Consensus| Z-Score| Sweep| Arb/g, ''),
    pnl: isFiniteNum(b.net_pnl_pct) ? Number(b.net_pnl_pct.toFixed(2)) : 0,
  }))

  return (
    <div className="space-y-4">
      <div className="glass rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-accent-gold/15 border border-accent-gold/35 flex items-center justify-center text-accent-gold">
            <Trophy size={15} />
          </div>
          <div>
            <h2 className="font-display font-semibold text-sm text-white leading-none">
              6-Bot Multi-Strategy Trading Arena
            </h2>
            <p className="label-micro text-text-muted mt-1">
              Identical live feeds · Equal ₹1,000 seed · Cycle #{cycles ?? 0}
            </p>
          </div>
        </div>
        <button
          onClick={onStepArena}
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent-gold/18 border border-accent-gold/50 text-accent-gold hover:bg-accent-gold/28 font-mono text-[11px] font-bold tracking-[0.06em] transition-all disabled:opacity-50"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={11} className="fill-current" />}
          Step Arena Cycle
        </button>
      </div>

      {/* Leaderboard Table */}
      <div className="glass rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-dark-900/95 border-b border-white/[0.06] font-mono text-[10px] uppercase tracking-[0.1em] text-text-muted">
              <tr>
                <th className="py-2.5 px-4">Rank</th>
                <th className="py-2.5 px-3">Bot Persona</th>
                <th className="py-2.5 px-3 text-right">Net PnL %</th>
                <th className="py-2.5 px-3 text-right">Equity (INR)</th>
                <th className="py-2.5 px-3 text-right">Win Rate</th>
                <th className="py-2.5 px-3 text-right">PF</th>
                <th className="py-2.5 px-3 text-right">Max DD</th>
                <th className="py-2.5 px-3 text-right">Sharpe</th>
                <th className="py-2.5 px-4 text-right">Trades</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.045] font-mono text-xs tabular-nums">
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-text-muted text-xs">
                    Arena leaderboard awaiting first evaluation cycle.
                  </td>
                </tr>
              ) : (
                sorted.map((bot, i) => {
                  const rank = isFiniteNum(bot.rank) ? bot.rank : i + 1
                  const pnl = bot.net_pnl_pct
                  const wr = normalizeWinRatePct(bot.win_rate_pct ?? bot.win_rate)
                  const sharpe = bot.sharpe ?? bot.sharpe_proxy
                  const trades = bot.trades ?? bot.trades_count ?? 0
                  return (
                    <tr key={bot.id || bot.name} className={rank === 1 ? 'bg-accent-gold/[0.06]' : 'hover:bg-white/[0.03]'}>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-bold border ${
                            rank === 1
                              ? 'bg-accent-gold/20 border-accent-gold/50 text-accent-gold'
                              : rank === 2
                                ? 'bg-white/[0.08] border-white/[0.18] text-white'
                                : rank === 3
                                  ? 'bg-[#b8873a]/15 border-[#b8873a]/35 text-[#e8c273]'
                                  : 'bg-dark-950/60 border-white/[0.06] text-text-muted'
                          }`}
                        >
                          {rank}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-sans font-semibold text-white text-[13px]">{bot.name}</div>
                        <div className="text-[10px] text-text-muted">
                          {bot.last_signal || bot.strategy || 'Live Feed Evaluation'}
                        </div>
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-bold ${
                          isFiniteNum(pnl) && pnl > 0
                            ? 'text-accent-green'
                            : isFiniteNum(pnl) && pnl < 0
                              ? 'text-accent-red'
                              : 'text-text-secondary'
                        }`}
                      >
                        {fmtPct(pnl, 2)}
                      </td>
                      <td className="py-3 px-3 text-right text-white">{fmtInr(bot.equity_inr, 0)}</td>
                      <td className="py-3 px-3 text-right text-text-primary">
                        {wr !== null ? `${wr.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right text-text-secondary">
                        {isFiniteNum(bot.profit_factor) ? bot.profit_factor.toFixed(2) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right text-accent-red">
                        {isFiniteNum(bot.max_drawdown_pct) ? `${Math.abs(bot.max_drawdown_pct).toFixed(2)}%` : '0.00%'}
                      </td>
                      <td className="py-3 px-3 text-right text-accent-gold">
                        {isFiniteNum(sharpe) ? sharpe.toFixed(2) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right text-text-secondary">{trades}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recharts PnL Comparison Bar Chart */}
      <div className="glass rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-display font-semibold text-sm text-white">Net PnL % Comparison</h3>
          <span className="label-micro text-text-muted">Paper execution · Zero live risk</span>
        </div>
        <div className="h-64 w-full">
          {chartData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-text-muted bg-dark-950/50 rounded-lg border border-white/[0.04]">
              Click Step Arena Cycle to populate bot comparison bars.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{ fill: '#9aa3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#5d6779', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                <Tooltip
                  formatter={(v: number) => [`${v >= 0 ? '+' : ''}${v.toFixed(2)}%`, 'Net PnL']}
                  contentStyle={{
                    backgroundColor: '#0d1017',
                    borderColor: 'rgba(255,255,255,0.1)',
                    borderRadius: 8,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
                <Bar dataKey="pnl" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.pnl >= 0 ? '#35d99a' : '#f4586f'} fillOpacity={0.85} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  )
}
