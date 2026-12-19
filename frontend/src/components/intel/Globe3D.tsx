'use client'
import React, { useEffect, useState, useRef } from 'react'
import { Globe as GlobeIcon } from 'lucide-react'
import Globe from 'react-globe.gl'

const HUBS = [
  { lat: 40.7128, lng: -74.006, label: 'New York', exchange: 'NYSE / Coinbase', color: '#d9a84e' },
  { lat: 51.5074, lng: -0.1278, label: 'London', exchange: 'LSE / Kraken', color: '#5b9dff' },
  { lat: 35.6762, lng: 139.6503, label: 'Tokyo', exchange: 'bitFlyer', color: '#35d99a' },
  { lat: 22.5431, lng: 114.0579, label: 'Hong Kong', exchange: 'HKEX / OKX', color: '#d9a84e' },
  { lat: 1.3521, lng: 103.8198, label: 'Singapore', exchange: 'Bybit', color: '#f4586f' },
  { lat: 25.2048, lng: 55.2708, label: 'Dubai', exchange: 'Bybit / HL', color: '#35d99a' },
  { lat: 37.7749, lng: -122.4194, label: 'San Francisco', exchange: 'Coinbase', color: '#5b9dff' },
  { lat: 52.52, lng: 13.405, label: 'Berlin', exchange: 'BSDEX', color: '#d9a84e' },
  { lat: -33.8688, lng: 151.2093, label: 'Sydney', exchange: 'Swyftx', color: '#35d99a' },
  { lat: 19.076, lng: 72.8777, label: 'Mumbai', exchange: 'Delta India', color: '#eeb144' },
  { lat: 43.6532, lng: -79.3832, label: 'Toronto', exchange: 'Shakepay', color: '#5b9dff' },
  { lat: -23.5505, lng: -46.6333, label: 'Sao Paulo', exchange: 'Mercado Bitcoin', color: '#f4586f' },
]

const ARCS = [
  { startLat: 40.7128, startLng: -74.006, endLat: 51.5074, endLng: -0.1278 },
  { startLat: 51.5074, startLng: -0.1278, endLat: 35.6762, endLng: 139.6503 },
  { startLat: 35.6762, startLng: 139.6503, endLat: 22.5431, endLng: 114.0579 },
  { startLat: 22.5431, startLng: 114.0579, endLat: 1.3521, endLng: 103.8198 },
  { startLat: 1.3521, startLng: 103.8198, endLat: 25.2048, endLng: 55.2708 },
  { startLat: 25.2048, startLng: 55.2708, endLat: 19.076, endLng: 72.8777 },
  { startLat: 37.7749, startLng: -122.4194, endLat: 40.7128, endLng: -74.006 },
  { startLat: 37.7749, startLng: -122.4194, endLat: -23.5505, endLng: -46.6333 },
  { startLat: -33.8688, startLng: 151.2093, endLat: 1.3521, endLng: 103.8198 },
  { startLat: 19.076, startLng: 72.8777, endLat: 52.52, endLng: 13.405 },
]

// Pinned HTTPS CDN textures
const GLOBE_IMG_URL = 'https://cdn.jsdelivr.net/npm/three-globe@2.31.1/example/img/earth-night.jpg'
const BUMP_IMG_URL = 'https://cdn.jsdelivr.net/npm/three-globe@2.31.1/example/img/earth-topology.png'

function hasWebGL(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')))
  } catch {
    return false
  }
}

class GlobeErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false }
  }
  static getDerivedStateFromError() {
    return { hasError: true }
  }
  render() {
    if (this.state.hasError) return this.props.fallback
    return this.props.children
  }
}

export default function Globe3D({ prices, height = 420 }: { prices?: Record<string, number>; height?: number }) {
  const globeRef = useRef<any>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const [webglOk, setWebglOk] = useState(true)
  const [dimensions, setDimensions] = useState({ width: 520, height })

  useEffect(() => {
    setMounted(true)
    setWebglOk(hasWebGL())
  }, [])

  useEffect(() => {
    if (!mounted) return
    const el = containerRef.current
    if (!el) return

    const updateSize = () => {
      const w = Math.max(240, Math.floor(el.clientWidth || 520))
      setDimensions({ width: w, height })
    }
    updateSize()

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener('resize', updateSize)
    return () => window.removeEventListener('resize', updateSize)
  }, [mounted, height])

  useEffect(() => {
    if (globeRef.current && webglOk) {
      try {
        const controls = globeRef.current.controls()
        if (controls) {
          controls.autoRotate = true
          controls.autoRotateSpeed = 0.55
        }
        globeRef.current.pointOfView({ lat: 20, lng: 20, altitude: 2.2 }, 0)
      } catch {}
    }
  }, [mounted, webglOk])

  const priceInfo = prices || {}

  const fallbackRadar = (
    <div
      className="flex flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-dark-950/80 px-4 text-center"
      style={{ height: Math.max(220, height - 48) }}
    >
      <div className="w-10 h-10 rounded-full border border-accent-gold/30 bg-accent-gold/10 flex items-center justify-center mb-3">
        <GlobeIcon className="w-5 h-5 text-accent-gold" />
      </div>
      <div className="text-xs font-display font-semibold text-text-primary mb-1">Global Liquidity Hubs</div>
      <p className="text-[11px] text-text-muted max-w-xs mb-4">
        Interactive 3D WebGL view is unavailable in this environment. Displaying active hub matrix instead.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 w-full max-w-md">
        {HUBS.slice(0, 9).map((h) => (
          <div key={h.label} className="px-2 py-1.5 rounded bg-dark-850 border border-white/[0.06] text-left">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-text-primary">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: h.color }} />
              {h.label}
            </div>
            <div className="text-[9px] font-mono text-text-muted truncate">{h.exchange}</div>
          </div>
        ))}
      </div>
    </div>
  )

  return (
    <div className="glass rounded-xl p-4 border border-white/[0.065]">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <GlobeIcon className="w-3.5 h-3.5 text-accent-gold" />
          <h3 className="text-sm font-display font-semibold text-text-primary">3D Global Radar</h3>
        </div>
        <div className="text-[10px] font-mono text-text-muted">12 liquidity hubs · live routing</div>
      </div>

      <div ref={containerRef} className="w-full overflow-hidden rounded-lg">
        {!mounted ? (
          <div className="rounded-lg bg-dark-850/70 animate-pulse" style={{ height: Math.max(220, height - 48) }} />
        ) : !webglOk ? (
          fallbackRadar
        ) : (
          <GlobeErrorBoundary fallback={fallbackRadar}>
            <Globe
              ref={globeRef}
              width={dimensions.width}
              height={Math.max(220, height - 48)}
              backgroundColor="rgba(0,0,0,0)"
              globeImageUrl={GLOBE_IMG_URL}
              bumpImageUrl={BUMP_IMG_URL}
              pointsData={HUBS}
              pointLat={(d: any) => d.lat}
              pointLng={(d: any) => d.lng}
              pointColor={(d: any) => d.color}
              pointAltitude={0.02}
              pointRadius={0.35}
              pointLabel={(d: any) => `
                <div style="background:#0d1017;border:1px solid rgba(217,168,78,0.4);border-radius:6px;padding:8px 10px;font-family:var(--font-mono),monospace">
                  <div style="color:#e9ecf4;font-weight:600;font-size:11px">${d.label}</div>
                  <div style="color:#9aa3b8;font-size:9px">${d.exchange}</div>
                  ${priceInfo.BTCUSDT ? `<div style="color:#35d99a;font-size:10px;margin-top:2px">BTC $${Math.round(priceInfo.BTCUSDT).toLocaleString()}</div>` : ''}
                </div>
              `}
              arcsData={ARCS}
              arcStartLat={(d: any) => d.startLat}
              arcStartLng={(d: any) => d.startLng}
              arcEndLat={(d: any) => d.endLat}
              arcEndLng={(d: any) => d.endLng}
              arcColor={() => ['#d9a84e', '#35d99a']}
              arcDashLength={0.4}
              arcDashGap={0.22}
              arcDashAnimateTime={2600}
              arcStroke={0.32}
              arcAltitudeAutoScale={0.4}
              atmosphereColor="#d9a84e"
              atmosphereAltitude={0.14}
            />
          </GlobeErrorBoundary>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 mt-2">
        {['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((sym) => {
          const px = priceInfo[sym]
          return (
            <div key={sym} className="bg-dark-850/80 border border-white/[0.06] rounded-lg px-2 py-1.5 text-center">
              <div className="text-[9px] font-mono text-text-muted">{sym.replace('USDT', '')}</div>
              <div className="text-xs font-mono tabular-nums font-semibold text-text-primary">
                {px != null && Number.isFinite(px)
                  ? px > 1000
                    ? `$${Math.round(px).toLocaleString()}`
                    : `$${Number(px).toFixed(2)}`
                  : '—'}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
