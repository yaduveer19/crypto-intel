'use client'
import React, { useEffect, useRef, useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { copilotChat } from '@/lib/api'
import { coinOf } from './dashboard/format'

interface Message {
  role: 'user' | 'assistant'
  content: string
}

interface CopilotChatProps {
  activeSymbol?: string
}

export default function CopilotChat({ activeSymbol = 'BTCUSDT' }: CopilotChatProps) {
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: `Desk Copilot synced to ${coinOf(activeSymbol)}. Query structure, liquidity, or risk levels.`,
    },
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [symbol, setSymbol] = useState(activeSymbol)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSymbol(activeSymbol)
  }, [activeSymbol])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendMessage = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || loading) return
    setInput('')
    setMessages((m) => [...m, { role: 'user', content: trimmed }])
    setLoading(true)

    try {
      const res = await copilotChat(trimmed, symbol)
      setMessages((m) => [...m, { role: 'assistant', content: res?.reply || 'No response returned.' }])
    } catch (err: any) {
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          content: err?.message ? `Copilot error: ${err.message}` : 'Copilot service unavailable.',
        },
      ])
    }
    setLoading(false)
  }

  const coin = coinOf(symbol)
  const quickChips = [
    `${coin} 4h setup`,
    'Liq magnets',
    'Risk check',
  ]

  return (
    <div className="flex flex-col h-[420px]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
        <div>
          <div className="label-micro !text-[9px] text-accent-gold">AI Quant Desk</div>
          <div className="text-[11px] font-mono text-text-secondary mt-0.5">Context: {coin}/USDT</div>
        </div>
        <select
          value={symbol}
          onChange={(e) => setSymbol(e.target.value)}
          className="bg-dark-950 text-text-primary font-mono text-[10.5px] rounded-md px-2 py-1 border border-white/[0.08] focus:border-accent-gold/50 focus:outline-none"
          aria-label="Copilot symbol"
        >
          <option value="BTCUSDT">BTC</option>
          <option value="ETHUSDT">ETH</option>
          <option value="SOLUSDT">SOL</option>
        </select>
      </div>

      {/* Quick query chips */}
      <div className="flex flex-wrap gap-1.5 py-2.5">
        {quickChips.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={loading}
            onClick={() => sendMessage(chip)}
            className="font-mono text-[10px] px-2 py-1 rounded-md border border-white/[0.08] bg-white/[0.03] text-text-secondary hover:text-accent-gold hover:border-accent-gold/35 disabled:opacity-40 transition-colors"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Transcript */}
      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[90%] rounded-lg px-3 py-2 text-[11.5px] leading-relaxed border whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'bg-accent-gold/[0.12] border-accent-gold/30 text-text-primary'
                  : 'bg-dark-950/75 border-white/[0.06] text-text-secondary'
              }`}
            >
              {msg.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bg-dark-950/75 border border-white/[0.06] rounded-lg px-3 py-2 text-[11px] font-mono text-text-muted flex items-center gap-2">
              <Loader2 className="w-3 h-3 animate-spin text-accent-gold" />
              <span>Analyzing {coin}...</span>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="pt-2.5 mt-2 border-t border-white/[0.06] flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              sendMessage(input)
            }
          }}
          placeholder={`Ask about ${coin} flow, levels, risk...`}
          className="flex-1 bg-dark-950 text-text-primary text-xs rounded-lg px-3 py-2 border border-white/[0.08] placeholder:text-text-muted focus:outline-none focus:border-accent-gold/50"
        />
        <button
          type="button"
          onClick={() => sendMessage(input)}
          disabled={loading || !input.trim()}
          className="px-3 py-2 rounded-lg bg-accent-gold/[0.14] border border-accent-gold/35 text-accent-gold hover:bg-accent-gold/[0.24] disabled:opacity-40 transition-colors"
          aria-label="Send message"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}
