import type { GuessRow, SignalColor } from './types'

/**
 * Evaluate a submitted token sequence against the hidden answer tokens.
 * Rules (identical to Equation Signal / Wordle):
 * 1. Exact position + token match -> 'green' (counted first)
 * 2. Remaining positions scanned left-to-right: if unmatched occurrences remain in answer -> 'yellow', else 'red'
 */
export function evaluateSignals(guess: readonly string[], answer: readonly string[]): SignalColor[] {
  const len = answer.length
  const result: SignalColor[] = new Array<SignalColor>(len).fill('red')
  const remaining = new Map<string, number>()

  // Pass 1: exact matches (green)
  for (let i = 0; i < len; i++) {
    if (guess[i] === answer[i]) {
      result[i] = 'green'
    } else {
      const tok = answer[i]
      remaining.set(tok, (remaining.get(tok) ?? 0) + 1)
    }
  }

  // Pass 2: present elsewhere (yellow) left-to-right
  for (let i = 0; i < len; i++) {
    if (result[i] === 'green') continue
    const tok = guess[i]
    const count = remaining.get(tok) ?? 0
    if (count > 0) {
      result[i] = 'yellow'
      remaining.set(tok, count - 1)
    }
  }

  return result
}

export function isAllGreen(signals: readonly SignalColor[]): boolean {
  return signals.length > 0 && signals.every((s) => s === 'green')
}

const SIGNAL_RANK: Record<SignalColor, number> = {
  red: 1,
  yellow: 2,
  green: 3,
}

/**
 * Merge keypad token status across all submitted rows.
 * Priority: green > yellow > red.
 */
export function computeKeypadSignals(rows: readonly GuessRow[]): Record<string, SignalColor> {
  const map: Record<string, SignalColor> = {}
  for (const row of rows) {
    for (let i = 0; i < row.tokens.length; i++) {
      const tok = row.tokens[i]
      const sig = row.signals[i]
      const prev = map[tok]
      if (!prev || SIGNAL_RANK[sig] > SIGNAL_RANK[prev]) {
        map[tok] = sig
      }
    }
  }
  return map
}

/** Normalize common ASCII keyboard characters to Equation Signal display symbols. */
export function normalizeClassicToken(ch: string): string | null {
  if (/^[0-9]$/.test(ch)) return ch
  switch (ch) {
    case '+':
      return '+'
    case '-':
    case '−':
      return '−'
    case '*':
    case 'x':
    case 'X':
    case '×':
      return '×'
    case '/':
    case '÷':
      return '÷'
    case '=':
      return '='
    case '^':
      return '^'
    default:
      return null
  }
}
