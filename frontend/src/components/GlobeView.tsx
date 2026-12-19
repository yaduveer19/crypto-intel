'use client'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { isFiniteNum } from './dashboard/format'

export interface GlobeNewsItem {
  title?: string
  headline?: string
  source?: string
  region?: string
  lat?: number | null
  lng?: number | null
  severity?: 'high' | 'med' | 'mod' | 'low' | string
  sentiment_score?: number | null
  url?: string
}

interface GlobePoint {
  lat: number
  lng: number
  label: string
  region: string
  severity: 'high' | 'med' | 'low'
  source?: string
  live: boolean
}

const FALLBACK_HUBS: GlobePoint[] = [
  { lat: 40.71, lng: -74.01, label: 'New York Liquidity Hub', region: 'US-East', severity: 'high', live: false },
  { lat: 51.51, lng: -0.13, label: 'London FX / Derivatives', region: 'UK', severity: 'med', live: false },
  { lat: 35.68, lng: 139.65, label: 'Tokyo Spot Desk', region: 'JP', severity: 'low', live: false },
  { lat: 22.32, lng: 114.17, label: 'Hong Kong Perps Hub', region: 'HK', severity: 'high', live: false },
  { lat: 1.35, lng: 103.82, label: 'Singapore Custody Hub', region: 'SG', severity: 'med', live: false },
  { lat: 25.2, lng: 55.27, label: 'Dubai Digital Hub', region: 'UAE', severity: 'low', live: false },
  { lat: 47.37, lng: 8.54, label: 'Zurich Institutional', region: 'CH', severity: 'low', live: false },
  { lat: 37.77, lng: -122.42, label: 'San Francisco Crypto Core', region: 'US-West', severity: 'med', live: false },
]

// Great-circle arc pairs between core liquidity venues
const ARCS: Array<[number, number]> = [
  [0, 1], // NY -> London
  [1, 3], // London -> HK
  [3, 4], // HK -> SG
  [1, 5], // London -> Dubai
  [0, 7], // NY -> SF
  [7, 2], // SF -> Tokyo
  [2, 3], // Tokyo -> HK
]

function normalizeSeverity(s?: string): 'high' | 'med' | 'low' {
  const k = (s || '').toLowerCase()
  if (k === 'high' || k === 'critical') return 'high'
  if (k === 'med' || k === 'mod' || k === 'medium') return 'med'
  return 'low'
}

export default function GlobeView({ news }: { news?: GlobeNewsItem[] }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rotRef = useRef({ lng: -0.45, lat: 0.28 })
  const dragRef = useRef({ active: false, startX: 0, startY: 0, baseLng: 0, baseLat: 0 })
  const projectedRef = useRef<Array<{ x: number; y: number; r: number; point: GlobePoint }>>([])
  const [hovered, setHovered] = useState<{ x: number; y: number; point: GlobePoint } | null>(null)
  const [size, setSize] = useState({ w: 320, h: 256 })

  const { points, liveCount } = useMemo(() => {
    const livePins: GlobePoint[] = []
    if (Array.isArray(news)) {
      news.forEach((n) => {
        if (isFiniteNum(n?.lat) && isFiniteNum(n?.lng)) {
          livePins.push({
            lat: n.lat,
            lng: n.lng,
            label: (n.title || n.headline || n.region || 'Macro event').slice(0, 72),
            region: n.region || 'Global',
            severity: normalizeSeverity(n.severity),
            source: n.source,
            live: true,
          })
        }
      })
    }
    if (livePins.length > 0) {
      return { points: [...livePins.slice(0, 18)], liveCount: livePins.length }
    }
    return { points: FALLBACK_HUBS, liveCount: 0 }
  }, [news])

  // ResizeObserver for crisp DPR-aware canvas
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 40 && rect.height > 40) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) })
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = size.w * dpr
    canvas.height = size.h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const cx = size.w / 2
    const cy = size.h / 2
    const R = Math.min(size.w, size.h) * 0.42

    // True spherical orthographic projection
    const project = (latDeg: number, lngDeg: number, rotLng: number, rotLat: number) => {
      const phi = (latDeg * Math.PI) / 180
      const lam = (lngDeg * Math.PI) / 180 + rotLng
      const cosPhi = Math.cos(phi)
      const sinPhi = Math.sin(phi)
      const cosLam = Math.cos(lam)
      const sinLam = Math.sin(lam)
      const cosT = Math.cos(rotLat)
      const sinT = Math.sin(rotLat)

      const x0 = cosPhi * sinLam
      const y0 = sinPhi
      const z0 = cosPhi * cosLam

      const y = y0 * cosT - z0 * sinT
      const z = y0 * sinT + z0 * cosT
      return { x: cx + R * x0, y: cy - R * y, z }
    }

    let animId = 0
    let t = 0

    const draw = () => {
      t += 0.012
      if (!dragRef.current.active) {
        rotRef.current.lng += 0.0022
      }

      const { lng: rotLng, lat: rotLat } = rotRef.current
      ctx.clearRect(0, 0, size.w, size.h)

      // Subtle warm-gold obsidian atmospheric halo
      const halo = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.24)
      halo.addColorStop(0, 'rgba(217, 168, 78, 0.08)')
      halo.addColorStop(0.6, 'rgba(217, 168, 78, 0.02)')
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = halo
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2)
      ctx.fill()

      // Sphere body shading
      const sphereFill = ctx.createRadialGradient(
        cx - R * 0.3,
        cy - R * 0.35,
        R * 0.1,
        cx,
        cy,
        R
      )
      sphereFill.addColorStop(0, 'rgba(28, 34, 46, 0.85)')
      sphereFill.addColorStop(0.75, 'rgba(13, 16, 23, 0.96)')
      sphereFill.addColorStop(1, 'rgba(6, 7, 11, 1)')
      ctx.fillStyle = sphereFill
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.fill()

      // Clip interior wireframe to sphere
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.clip()

      // True latitude parallels (-60, -30, 0, +30, +60)
      const lats = [-60, -30, 0, 30, 60]
      lats.forEach((lat) => {
        ctx.beginPath()
        let started = false
        for (let lng = -180; lng <= 180; lng += 6) {
          const p = project(lat, lng, rotLng, rotLat)
          if (p.z > 0) {
            if (!started) {
              ctx.moveTo(p.x, p.y)
              started = true
            } else {
              ctx.lineTo(p.x, p.y)
            }
          } else {
            started = false
          }
        }
        ctx.strokeStyle = lat === 0 ? 'rgba(217, 168, 78, 0.18)' : 'rgba(255, 255, 255, 0.065)'
        ctx.lineWidth = lat === 0 ? 0.9 : 0.6
        ctx.stroke()
      })

      // True longitude meridians every 30 deg
      for (let lng = -180; lng < 180; lng += 30) {
        ctx.beginPath()
        let started = false
        for (let lat = -85; lat <= 85; lat += 5) {
          const p = project(lat, lng, rotLng, rotLat)
          if (p.z > 0) {
            if (!started) {
              ctx.moveTo(p.x, p.y)
              started = true
            } else {
              ctx.lineTo(p.x, p.y)
            }
          } else {
            started = false
          }
        }
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)'
        ctx.lineWidth = 0.6
        ctx.stroke()
      }

      // Great-circle arcs between reference liquidity hubs
      const arcSource = FALLBACK_HUBS
      ARCS.forEach(([aIdx, bIdx], arcI) => {
        const a = arcSource[aIdx]
        const b = arcSource[bIdx]
        if (!a || !b) return
        const steps = 26
        ctx.beginPath()
        let started = false
        for (let s = 0; s <= steps; s++) {
          const f = s / steps
          const lat = a.lat + (b.lat - a.lat) * f
          const dLng = ((b.lng - a.lng + 540) % 360) - 180
          const lng = a.lng + dLng * f
          const p = project(lat, lng, rotLng, rotLat)
          // Loft curve subtly outward
          const loft = 1 + Math.sin(f * Math.PI) * 0.055
          const ax = cx + (p.x - cx) * loft
          const ay = cy + (p.y - cy) * loft
          if (p.z > -0.05) {
            if (!started) {
              ctx.moveTo(ax, ay)
              started = true
            } else {
              ctx.lineTo(ax, ay)
            }
          } else {
            started = false
          }
        }
        ctx.strokeStyle = 'rgba(217, 168, 78, 0.16)'
        ctx.lineWidth = 0.9
        ctx.stroke()

        // Traveling signal pulse along arc
        const pulseF = (t * 0.35 + arcI * 0.27) % 1
        const pLat = a.lat + (b.lat - a.lat) * pulseF
        const pDLng = ((b.lng - a.lng + 540) % 360) - 180
        const pLng = a.lng + pDLng * pulseF
        const pp = project(pLat, pLng, rotLng, rotLat)
        if (pp.z > 0.1) {
          const loft = 1 + Math.sin(pulseF * Math.PI) * 0.055
          ctx.beginPath()
          ctx.arc(cx + (pp.x - cx) * loft, cy + (pp.y - cy) * loft, 1.4, 0, Math.PI * 2)
          ctx.fillStyle = '#d9a84e'
          ctx.fill()
        }
      })

      ctx.restore()

      // Sphere outer hairline rim
      ctx.strokeStyle = 'rgba(217, 168, 78, 0.26)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.stroke()

      // Plot points (live geo-tagged news or fallback hubs)
      const hits: Array<{ x: number; y: number; r: number; point: GlobePoint }> = []
      const severityColor = {
        high: '#f4586f',
        med: '#d9a84e',
        low: '#35d99a',
      }

      points.forEach((pt, idx) => {
        const p = project(pt.lat, pt.lng, rotLng, rotLat)
        if (p.z <= 0) return

        const alpha = 0.35 + Math.min(0.65, p.z * 0.85)
        const baseSize = pt.severity === 'high' ? 4 : pt.severity === 'med' ? 3.2 : 2.5
        const color = severityColor[pt.severity]

        // Pulse ring for high severity pins
        if (pt.severity === 'high') {
          const pulse = ((t * 0.9 + idx * 0.31) % 1)
          ctx.beginPath()
          ctx.arc(p.x, p.y, baseSize + pulse * 10, 0, Math.PI * 2)
          ctx.strokeStyle = color
          ctx.globalAlpha = (1 - pulse) * 0.45 * alpha
          ctx.lineWidth = 1
          ctx.stroke()
          ctx.globalAlpha = 1
        }

        ctx.beginPath()
        ctx.arc(p.x, p.y, baseSize, 0, Math.PI * 2)
        ctx.globalAlpha = alpha
        ctx.fillStyle = color
        ctx.fill()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#0a0c11'
        ctx.stroke()
        ctx.globalAlpha = 1

        hits.push({ x: p.x, y: p.y, r: Math.max(9, baseSize + 6), point: pt })
      })

      projectedRef.current = hits
      animId = requestAnimationFrame(draw)
    }

    draw()
    return () => cancelAnimationFrame(animId)
  }, [size, points])

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      baseLng: rotRef.current.lng,
      baseLat: rotRef.current.lat,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX
      const dy = e.clientY - dragRef.current.startY
      rotRef.current.lng = dragRef.current.baseLng + dx * 0.008
      rotRef.current.lat = Math.max(-1.0, Math.min(1.0, dragRef.current.baseLat + dy * 0.006))
      setHovered(null)
      return
    }

    const hit = projectedRef.current.find((h) => Math.hypot(h.x - mx, h.y - my) <= h.r)
    setHovered(hit ? { x: hit.x, y: hit.y, point: hit.point } : null)
  }

  const handlePointerUp = () => {
    dragRef.current.active = false
  }

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065] flex flex-col relative overflow-hidden">
      <div className="flex items-center justify-between mb-2 relative z-10">
        <div>
          <div className="label-micro !text-[9px] text-text-muted">Geo Intelligence</div>
          <h3 className="text-[13px] font-semibold text-text-primary mt-1">Global Macro &amp; Liquidity</h3>
        </div>
        <span className="font-mono text-[9.5px] uppercase tracking-[0.1em] px-1.5 py-0.5 rounded border border-white/[0.08] bg-white/[0.03] text-text-secondary">
          {liveCount > 0 ? `${liveCount} LIVE PINS` : 'HUBS'}
        </span>
      </div>

      <div ref={wrapRef} className="relative w-full h-[250px] select-none">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            dragRef.current.active = false
            setHovered(null)
          }}
          className="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
          aria-label="Interactive orthographic macro globe"
        />

        {hovered && (
          <div
            className="pointer-events-none absolute z-20 max-w-[200px] rounded-lg bg-dark-950/95 border border-accent-gold/35 px-2.5 py-1.5 shadow-xl"
            style={{
              left: hovered.x > size.w * 0.55 ? undefined : Math.min(size.w - 180, hovered.x + 12),
              right: hovered.x > size.w * 0.55 ? size.w - hovered.x + 12 : undefined,
              top: Math.max(6, Math.min(size.h - 60, hovered.y - 12)),
            }}
          >
            <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.1em]">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor:
                    hovered.point.severity === 'high'
                      ? '#f4586f'
                      : hovered.point.severity === 'med'
                        ? '#d9a84e'
                        : '#35d99a',
                }}
              />
              <span className="text-accent-gold">{hovered.point.region}</span>
            </div>
            <div className="text-[10.5px] text-text-primary mt-0.5 leading-snug">
              {hovered.point.label}
            </div>
            {hovered.point.source && (
              <div className="font-mono text-[9px] text-text-muted mt-0.5">{hovered.point.source}</div>
            )}
          </div>
        )}
      </div>

      <div className="mt-1 flex items-center justify-between text-[9.5px] font-mono text-text-muted">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-accent-red" /> High
          </span>
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-accent-gold" /> Med
          </span>
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-accent-green" /> Low
          </span>
        </div>
        <span className="text-[9px] uppercase tracking-[0.08em]">Drag to rotate</span>
      </div>
    </div>
  )
}
