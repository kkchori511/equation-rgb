import { describe, it, expect } from 'vitest'
import { evaluateSignals, isAllGreen, computeKeypadSignals } from './signal'
import {
  CLASSIC_LENGTH,
  FALLBACK_CLASSIC_EQUATIONS,
  evaluateClassicExpression,
  validateClassicEquation,
  generateClassicPuzzle,
} from './classic'

describe('evaluateSignals', () => {
  it('marks exact matches green, misplaced yellow, absent red', () => {
    const ans = ['3', '0', '−', '6', '×', '2', '=', '1', '8']
    const guess = ['6', '×', '7', '−', '1', '2', '=', '3', '0']
    const sig = evaluateSignals(guess, ans)
    expect(sig).toEqual([
      'yellow', // 6
      'yellow', // ×
      'red', // 7
      'yellow', // −
      'yellow', // 1
      'green', // 2 (index 5 matches ans[5] === '2')
      'green', // =
      'yellow', // 3
      'yellow', // 0
    ])
    expect(isAllGreen(sig)).toBe(false)
  })

  it('prioritizes green before yellow for duplicate tokens', () => {
    // Answer has a single '3' at index 3; guess puts '3' at index 0 and index 3
    const ans = ['1', '+', '2', '3']
    const guess = ['3', '+', '2', '3']
    const sig = evaluateSignals(guess, ans)
    expect(sig).toEqual(['red', 'green', 'green', 'green'])
  })

  it('assigns yellow left-to-right when duplicate exceeds answer count', () => {
    const ans = ['4', '+', '1', '=', '5']
    const guess = ['1', '4', '4', '=', '5']
    const sig = evaluateSignals(guess, ans)
    expect(sig).toEqual(['yellow', 'yellow', 'red', 'green', 'green'])
  })

  it('merges keypad signals with priority green > yellow > red', () => {
    const map = computeKeypadSignals([
      { tokens: ['3', '4'], signals: ['red', 'yellow'], isSolved: false, submittedAt: 1 },
      { tokens: ['3', '4'], signals: ['yellow', 'green'], isSolved: false, submittedAt: 2 },
      { tokens: ['4', '3'], signals: ['red', 'red'], isSolved: false, submittedAt: 3 },
    ])
    expect(map['3']).toBe('yellow')
    expect(map['4']).toBe('green')
  })
})

describe('classic equation evaluator & validator', () => {
  it('respects operator precedence (^ right-assoc > × ÷ > + −)', () => {
    expect(evaluateClassicExpression([...'2+3^2'])?.n).toBe(11n)
    expect(evaluateClassicExpression([...'2×3^2'])?.n).toBe(18n)
    expect(evaluateClassicExpression([...'3^2×2'])?.n).toBe(18n)
    expect(evaluateClassicExpression([...'2^3^2'])?.n).toBe(512n)
    expect(evaluateClassicExpression([...'6÷2×3'])?.n).toBe(9n)
  })

  it('rejects leading zeros, division by zero, and mismatched sides', () => {
    expect(validateClassicEquation([...'07+12=190']).valid).toBe(false)
    expect(validateClassicEquation([...'8÷0+12=12']).valid).toBe(false)
    expect(validateClassicEquation([...'6×7−12=31']).valid).toBe(false)
    expect(validateClassicEquation([...'6×7−12=30']).valid).toBe(true)
    expect(validateClassicEquation([...'7×6=21×2']).valid).toBe(false) // 8 chars
    expect(validateClassicEquation([...'12×3=18×2']).valid).toBe(true) // 9 chars
    // Exact rational valueLabel and distinct exponent-range message (v1.4.0 P2-5)
    const fracCheck = validateClassicEquation([...'1÷3=2÷6+0'])
    expect(fracCheck.valid).toBe(true)
    expect(fracCheck.valueLabel).toBe('1/3')
    const expCheck = validateClassicEquation([...'2^13=2^13'])
    expect(expCheck.valid).toBe(false)
    expect(expCheck.reason).toContain('0~12')
  })

  it('validates every equation in FALLBACK_CLASSIC_EQUATIONS', () => {
    for (const eq of FALLBACK_CLASSIC_EQUATIONS) {
      const tokens = [...eq]
      expect(tokens.length, eq).toBe(CLASSIC_LENGTH)
      const check = validateClassicEquation(tokens)
      expect(check.valid, `${eq}: ${check.reason ?? ''}`).toBe(true)
      expect(check.value).toBeGreaterThanOrEqual(1)
      expect(check.value).toBeLessThanOrEqual(99999)
    }
  })

  it('generates 200 valid 9-cell classic puzzles matching all rules', () => {
    let seed = 42
    const seededRng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    for (let i = 0; i < 200; i++) {
      const p = generateClassicPuzzle(seededRng)
      expect(p.tokens.length).toBe(CLASSIC_LENGTH)
      const check = validateClassicEquation(p.tokens)
      expect(check.valid).toBe(true)
      expect(check.value).toBeGreaterThanOrEqual(1)
      expect(check.value).toBeLessThanOrEqual(99999)
      const digits = new Set(p.tokens.filter((t) => t >= '0' && t <= '9'))
      expect(digits.size).toBeGreaterThanOrEqual(3)
    }
  })
})
