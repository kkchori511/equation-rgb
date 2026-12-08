import type { SignalColor } from '../engine/types'
import { MathToken, getTokenAriaLabel, getTokenSizeClass } from './MathToken'

interface SignalTileProps {
  token?: string
  signal?: SignalColor
  index?: number
  active?: boolean
  compact?: boolean
  hiddenToken?: boolean
  onClick?: () => void
}

const SIGNAL_LABEL: Record<SignalColor, string> = {
  green: '위치 일치',
  yellow: '다른 위치',
  red: '일치 없음',
}

export function SignalTile({
  token = '',
  signal,
  index,
  active = false,
  compact = false,
  hiddenToken = false,
  onClick,
}: SignalTileProps) {
  const stateClass = signal ? `tile-${signal}` : token ? 'tile-filled' : 'tile-empty'
  const lenClass = !hiddenToken ? getTokenSizeClass(token) : ''

  const posPrefix = index !== undefined ? `${index + 1}번째 칸, ` : ''
  const tokenDesc = hiddenToken ? '숨김' : getTokenAriaLabel(token)
  const stateDesc = signal ? `, ${SIGNAL_LABEL[signal]}` : ''
  const ariaLabel = `${posPrefix}${tokenDesc}${stateDesc}`

  return (
    <button
      type="button"
      className={`sig-tile ${stateClass} ${active ? 'tile-active' : ''} ${compact ? 'tile-compact' : ''} ${lenClass}`}
      onClick={onClick}
      disabled={!onClick}
      aria-label={ariaLabel}
    >
      <span className="sig-tile-gloss" aria-hidden="true" />
      <span className="sig-tile-text">{hiddenToken ? '' : <MathToken token={token} />}</span>
    </button>
  )
}
