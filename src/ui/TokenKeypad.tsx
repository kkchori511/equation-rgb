import { Delete, CornerDownLeft, RotateCcw } from 'lucide-react'
import type { SignalColor, TokenKeyGroup } from '../engine/types'

interface TokenKeypadProps {
  groups: TokenKeyGroup[]
  keySignals: Record<string, SignalColor>
  canSubmit: boolean
  disabled?: boolean
  onToken: (token: string) => void
  onBackspace: () => void
  onClear: () => void
  onSubmit: () => void
}

export function TokenKeypad({
  groups,
  keySignals,
  canSubmit,
  disabled = false,
  onToken,
  onBackspace,
  onClear,
  onSubmit,
}: TokenKeypadProps) {
  return (
    <div className="keypad-wrap">
      {groups.map((group) => (
        <div key={group.label} className="keypad-group">
          <div className="keypad-group-label">{group.label}</div>
          <div className="keypad-row">
            {group.tokens.map((tok) => {
              const sig = keySignals[tok]
              const cls = sig ? `key-${sig}` : ''
              const wide = tok.length >= 3 ? 'key-wide' : ''
              return (
                <button
                  key={tok}
                  type="button"
                  className={`key-btn ${cls} ${wide}`}
                  disabled={disabled}
                  onClick={() => onToken(tok)}
                >
                  {tok}
                </button>
              )
            })}
          </div>
        </div>
      ))}

      <div className="keypad-actions">
        <button type="button" className="key-action-btn key-clear" disabled={disabled} onClick={onClear}>
          <RotateCcw size={16} /> 비우기
        </button>
        <button type="button" className="key-action-btn key-back" disabled={disabled} onClick={onBackspace}>
          <Delete size={18} /> 지우기
        </button>
        <button
          type="button"
          className="key-action-btn key-submit"
          disabled={disabled || !canSubmit}
          onClick={onSubmit}
        >
          <CornerDownLeft size={18} /> 제출
        </button>
      </div>
    </div>
  )
}
