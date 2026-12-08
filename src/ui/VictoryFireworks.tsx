import { useEffect, useMemo } from 'react'
import { playVictoryFanfare } from './sound'

interface VictoryFireworksProps {
  /** Unique key per victory event (changes trigger a fresh firework burst) */
  eventKey: string
  badge?: string
  title: string
  subtitle?: string
  isGrandChampion?: boolean
  /** Floating non-blocking mode for classroom broadcaster so answers & controls stay clickable */
  nonBlocking?: boolean
  /** Optional auto-dismiss duration in ms */
  autoCloseMs?: number
  onDismiss?: () => void
}

const COLORS = ['#58E0A2', '#FFD05E', '#FF8FA1', '#48A7FF', '#FFCA05', '#15BB59', '#F44349', '#A855F7']

interface Spark {
  id: number
  originX: number
  originY: number
  dx: number
  dy: number
  fall: number
  spin: number
  delay: number
  size: number
  color: string
  shape: 'rect' | 'circle'
}

function buildSparks(seedStr: string, count: number): Spark[] {
  let seed = 0
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0
  }
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0x100000000
  }

  const origins = [
    { x: 24, y: 42 },
    { x: 50, y: 34 },
    { x: 76, y: 42 },
  ]

  const out: Spark[] = []
  for (let i = 0; i < count; i++) {
    const o = origins[i % origins.length]
    const angle = rng() * Math.PI * 2
    const speed = 75 + rng() * 195
    out.push({
      id: i,
      originX: o.x + (rng() - 0.5) * 8,
      originY: o.y + (rng() - 0.5) * 8,
      dx: Math.cos(angle) * speed,
      dy: Math.sin(angle) * speed - 40,
      fall: 90 + rng() * 130,
      spin: Math.round((rng() - 0.5) * 720),
      delay: Math.floor(i / 18) * 0.22 + rng() * 0.14,
      size: 7 + Math.round(rng() * 7),
      color: COLORS[i % COLORS.length],
      shape: i % 3 === 0 ? 'circle' : 'rect',
    })
  }
  return out
}

export function VictoryFireworks({
  eventKey,
  badge = '승리',
  title,
  subtitle,
  isGrandChampion = false,
  nonBlocking = false,
  autoCloseMs,
  onDismiss,
}: VictoryFireworksProps) {
  const sparks = useMemo(
    () => buildSparks(eventKey, isGrandChampion ? 72 : 48),
    [eventKey, isGrandChampion],
  )

  useEffect(() => {
    playVictoryFanfare()
  }, [eventKey])

  useEffect(() => {
    if (!autoCloseMs || !onDismiss) return
    const id = window.setTimeout(onDismiss, autoCloseMs)
    return () => window.clearTimeout(id)
  }, [autoCloseMs, eventKey, onDismiss])

  return (
    <div
      className={`fireworks-overlay ${nonBlocking ? 'fireworks-nonblocking' : ''}`}
      role="status"
      aria-live="assertive"
      onClick={nonBlocking ? undefined : onDismiss}
    >
      <div className="fireworks-sky" aria-hidden="true">
        {sparks.map((s) => (
          <span
            key={s.id}
            className={`fw-spark ${s.shape === 'circle' ? 'fw-circle' : ''}`}
            style={{
              left: `${s.originX}%`,
              top: `${s.originY}%`,
              width: `${s.size}px`,
              height: `${s.shape === 'circle' ? s.size : Math.round(s.size * 0.58)}px`,
              background: s.color,
              animationDelay: `${s.delay}s`,
              ['--dx' as string]: `${Math.round(s.dx)}px`,
              ['--dy' as string]: `${Math.round(s.dy)}px`,
              ['--fall' as string]: `${Math.round(s.fall)}px`,
              ['--spin' as string]: `${s.spin}deg`,
            }}
          />
        ))}
      </div>

      <div
        className={`victory-banner ${isGrandChampion ? 'victory-champion' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src="./assets/trophy-glow.svg"
          alt=""
          className="victory-trophy"
        />
        <span className="victory-badge">{badge}</span>
        <h2 className="victory-title">{title}</h2>
        {subtitle && <p className="victory-sub">{subtitle}</p>}
        {onDismiss && (
          <button type="button" className="btn-primary victory-ok-btn" onClick={onDismiss}>
            {nonBlocking ? '닫기' : '확인'}
          </button>
        )}
      </div>
    </div>
  )
}
