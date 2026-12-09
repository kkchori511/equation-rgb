import type { Puzzle, TokenKeyGroup } from './types'

export const CLASSIC_LENGTH = 9

export const CLASSIC_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
export const CLASSIC_OPERATORS = ['+', '−', '×', '÷', '^', '='] as const
export const CLASSIC_ALL_TOKENS = [...CLASSIC_DIGITS, ...CLASSIC_OPERATORS] as const

export const CLASSIC_KEY_GROUPS: TokenKeyGroup[] = [
  { label: '숫자', tokens: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] },
  { label: '연산 기호', tokens: ['+', '−', '×', '÷', '^', '='] },
]

interface Rational {
  n: bigint
  d: bigint
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a
  let y = b < 0n ? -b : b
  while (y !== 0n) {
    const t = x % y
    x = y
    y = t
  }
  return x
}

function makeRat(n: bigint, d: bigint = 1n): Rational | null {
  if (d === 0n) return null
  if (d < 0n) {
    n = -n
    d = -d
  }
  if (n === 0n) return { n: 0n, d: 1n }
  const g = gcd(n, d)
  return { n: n / g, d: d / g }
}

function addRat(a: Rational, b: Rational): Rational {
  return makeRat(a.n * b.d + b.n * a.d, a.d * b.d)!
}

function subRat(a: Rational, b: Rational): Rational {
  return makeRat(a.n * b.d - b.n * a.d, a.d * b.d)!
}

function mulRat(a: Rational, b: Rational): Rational {
  return makeRat(a.n * b.n, a.d * b.d)!
}

function divRat(a: Rational, b: Rational): Rational | null {
  if (b.n === 0n) return null
  return makeRat(a.n * b.d, a.d * b.n)
}

function powRat(base: Rational, exp: Rational): Rational | null {
  // Only integer exponents in reasonable range to prevent DoS / huge bigint
  if (exp.d !== 1n) return null
  if (exp.n < 0n || exp.n > 12n) return null
  const e = Number(exp.n)
  if (base.n === 0n && e === 0) return null
  const n = base.n ** BigInt(e)
  const d = base.d ** BigInt(e)
  if (n > 10_000_000_000n || n < -10_000_000_000n) return null
  return makeRat(n, d)
}

function eqRat(a: Rational, b: Rational): boolean {
  return a.n === b.n && a.d === b.d
}

const OP_SET = new Set(['+', '−', '×', '÷', '^'])

interface LexToken {
  kind: 'num' | 'op'
  value: string
}

/**
 * Lex a single side (no '=') of a classic equation.
 * Rejects leading zeros (like 07), consecutive operators, leading/trailing operators.
 */
function lexSide(chars: readonly string[]): LexToken[] | null {
  if (chars.length === 0) return null
  const tokens: LexToken[] = []
  let i = 0

  while (i < chars.length) {
    const ch = chars[i]
    if (ch >= '0' && ch <= '9') {
      let numStr = ''
      while (i < chars.length && chars[i] >= '0' && chars[i] <= '9') {
        numStr += chars[i]
        i++
      }
      // Leading zero prohibited for multi-digit numbers (07)
      if (numStr.length > 1 && numStr[0] === '0') return null
      if (tokens.length > 0 && tokens[tokens.length - 1].kind === 'num') return null
      tokens.push({ kind: 'num', value: numStr })
    } else if (OP_SET.has(ch)) {
      if (tokens.length === 0 || tokens[tokens.length - 1].kind === 'op') return null
      tokens.push({ kind: 'op', value: ch })
      i++
    } else {
      return null
    }
  }

  if (tokens.length === 0 || tokens[tokens.length - 1].kind === 'op') return null
  return tokens
}

function formatRational(r: Rational): string {
  return r.d === 1n ? r.n.toString() : `${r.n.toString()}/${r.d.toString()}`
}

type EvalFailureReason = 'exponent_range' | 'div_zero' | 'syntax'

function evaluateClassicExpressionDetailed(
  chars: readonly string[],
): { value: Rational } | { error: EvalFailureReason } {
  const tokens = lexSide(chars)
  if (!tokens) return { error: 'syntax' }

  let pos = 0
  let failure: EvalFailureReason = 'syntax'

  function parseAddSub(): Rational | null {
    let left = parseMulDiv()
    if (!left) return null
    while (pos < tokens!.length && (tokens![pos].value === '+' || tokens![pos].value === '−')) {
      const op = tokens![pos].value
      pos++
      const right = parseMulDiv()
      if (!right) return null
      left = op === '+' ? addRat(left, right) : subRat(left, right)
    }
    return left
  }

  function parseMulDiv(): Rational | null {
    let left = parsePow()
    if (!left) return null
    while (pos < tokens!.length && (tokens![pos].value === '×' || tokens![pos].value === '÷')) {
      const op = tokens![pos].value
      pos++
      const right = parsePow()
      if (!right) return null
      if (op === '÷' && right.n === 0n) {
        failure = 'div_zero'
        return null
      }
      left = op === '×' ? mulRat(left, right) : divRat(left, right)
      if (!left) return null
    }
    return left
  }

  function parsePow(): Rational | null {
    const base = parsePrimary()
    if (!base) return null
    if (pos < tokens!.length && tokens![pos].value === '^') {
      pos++
      const exp = parsePow()
      if (!exp) return null
      const res = powRat(base, exp)
      if (!res) {
        failure = 'exponent_range'
        return null
      }
      return res
    }
    return base
  }

  function parsePrimary(): Rational | null {
    const t = tokens![pos]
    if (!t || t.kind !== 'num') return null
    pos++
    return makeRat(BigInt(t.value), 1n)
  }

  const res = parseAddSub()
  if (!res || pos !== tokens.length) return { error: failure }
  return { value: res }
}

/**
 * Evaluate a single expression side with exact rational arithmetic:
 * Precedence: ^ (right-associative) > × ÷ (left-associative) > + − (left-associative)
 */
export function evaluateClassicExpression(chars: readonly string[]): Rational | null {
  const out = evaluateClassicExpressionDetailed(chars)
  return 'value' in out ? out.value : null
}

/**
 * Validate a 9-cell classic answer equation (used for puzzle generation & 1:1 custom problem validation).
 */
export function validateClassicEquation(tokens: readonly string[]): {
  valid: boolean
  value?: number
  valueLabel?: string
  reason?: string
} {
  if (tokens.length !== CLASSIC_LENGTH) {
    return { valid: false, reason: `정답 수식은 정확히 ${CLASSIC_LENGTH}칸이어야 합니다.` }
  }

  const eqIndices: number[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === '=') eqIndices.push(i)
  }
  if (eqIndices.length === 0) {
    return { valid: false, reason: '등호(=)가 하나 이상 필요합니다.' }
  }

  const sides: string[][] = []
  let start = 0
  for (const idx of eqIndices) {
    sides.push(tokens.slice(start, idx))
    start = idx + 1
  }
  sides.push(tokens.slice(start))

  let targetVal: Rational | null = null
  for (const side of sides) {
    const evalOut = evaluateClassicExpressionDetailed(side)
    if ('error' in evalOut) {
      if (evalOut.error === 'exponent_range') {
        return {
          valid: false,
          reason: '거듭제곱의 지수는 0~12 사이의 정수만 사용할 수 있습니다(0^0 및 과도한 거듭제곱 제외).',
        }
      }
      if (evalOut.error === 'div_zero') {
        return { valid: false, reason: '0으로 나눌 수 없습니다.' }
      }
      return { valid: false, reason: '수식 문법이 올바르지 않습니다.' }
    }
    const val = evalOut.value
    if (!targetVal) {
      targetVal = val
    } else if (!eqRat(targetVal, val)) {
      return { valid: false, reason: '양변의 계산 결과가 같지 않습니다.' }
    }
  }

  const numericVal =
    targetVal && targetVal.d === 1n ? Number(targetVal.n) : targetVal ? Number(targetVal.n) / Number(targetVal.d) : undefined
  const valueLabel = targetVal ? formatRational(targetVal) : undefined
  return { valid: true, value: numericVal, valueLabel }
}

function randInt(min: number, max: number, rng: () => number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]
}

function countDistinctDigits(tokens: readonly string[]): number {
  const set = new Set<string>()
  for (const t of tokens) {
    if (t >= '0' && t <= '9') set.add(t)
  }
  return set.size
}

function hasNoOp(expr: string): boolean {
  // Reject +0, −0, ×1, ÷1, ×0, ÷0, 1×, 0+
  if (/(?:\+0|−0|×1|÷1|×0|÷0|\^0|\^1)(?![0-9])/.test(expr)) return true
  if (/(?:^|[+−=])(?:1×|0\+)/.test(expr)) return true
  return false
}

export const FALLBACK_CLASSIC_EQUATIONS = [
  '6×7−12=30',
  '30−6×2=18',
  '2^3+19=27',
  '5^2−12=13',
  '48÷6+7=15',
  '9×8−35=37',
  '3^3+14=41',
  '72÷9×4=32',
  '4^2+29=45',
  '84÷7+6=18',
  '12×3=18×2',
  '6^2−19=17',
  '12×5−8=52',
  '54÷6+9=18',
  '2^4+38=54',
] as const

function tryGenerateCandidate(rng: () => number): string | null {
  const styleRoll = rng()

  // Style 1: a op b = c (1 operator, bigger numbers)
  if (styleRoll < 0.25) {
    const op = pick(['+', '−', '×', '÷', '^'] as const, rng)
    if (op === '^') {
      const base = randInt(2, 12, rng)
      const exp = pick([2, 3] as const, rng)
      const val = base ** exp
      const candidate = `${base}^${exp}=${val}`
      if (candidate.length === CLASSIC_LENGTH) return candidate
      // With a second operator below
      return null
    }
    if (op === '×') {
      const a = randInt(12, 99, rng)
      const b = randInt(2, 99, rng)
      const val = a * b
      const candidate = `${a}×${b}=${val}`
      if (candidate.length === CLASSIC_LENGTH && val <= 99999) return candidate
      return null
    }
    if (op === '÷') {
      const b = randInt(2, 49, rng)
      const q = randInt(2, 99, rng)
      const a = b * q
      const candidate = `${a}÷${b}=${q}`
      if (candidate.length === CLASSIC_LENGTH) return candidate
      return null
    }
    if (op === '+') {
      const a = randInt(12, 999, rng)
      const b = randInt(12, 999, rng)
      const val = a + b
      const candidate = `${a}+${b}=${val}`
      if (candidate.length === CLASSIC_LENGTH && val <= 99999) return candidate
      return null
    }
    // op === '−'
    const b = randInt(12, 499, rng)
    const val = randInt(12, 499, rng)
    const a = b + val
    const candidate = `${a}−${b}=${val}`
    if (candidate.length === CLASSIC_LENGTH) return candidate
    return null
  }

  // Style 2: Power + second operator: e.g. 2^3+19=27, 45−3^2=36, 2×3^2=18
  if (styleRoll < 0.55) {
    const base = randInt(2, 12, rng)
    const exp = pick([2, 3] as const, rng)
    const pVal = base ** exp
    const op = pick(['+', '−', '×'] as const, rng)
    const leftPower = rng() < 0.65

    if (op === '+') {
      const k = randInt(2, 99, rng)
      const val = pVal + k
      const candidate = leftPower ? `${base}^${exp}+${k}=${val}` : `${k}+${base}^${exp}=${val}`
      if (candidate.length === CLASSIC_LENGTH && val >= 1 && val <= 99999) return candidate
      return null
    }
    if (op === '−') {
      if (leftPower) {
        if (pVal <= 3) return null
        const k = randInt(2, Math.min(99, pVal - 1), rng)
        const val = pVal - k
        const candidate = `${base}^${exp}−${k}=${val}`
        if (candidate.length === CLASSIC_LENGTH && val >= 1) return candidate
      } else {
        const val = randInt(2, 99, rng)
        const k = pVal + val
        const candidate = `${k}−${base}^${exp}=${val}`
        if (candidate.length === CLASSIC_LENGTH && k <= 999) return candidate
      }
      return null
    }
    // op === '×'
    const k = randInt(2, 15, rng)
    const val = pVal * k
    const candidate = leftPower ? `${base}^${exp}×${k}=${val}` : `${k}×${base}^${exp}=${val}`
    if (candidate.length === CLASSIC_LENGTH && val <= 99999) return candidate
    return null
  }

  // Style 3: Two-operator arithmetic: a op1 b op2 c = val
  if (styleRoll < 0.88) {
    const op1 = pick(['+', '−', '×', '÷'] as const, rng)
    const op2 = pick(['+', '−', '×', '÷'] as const, rng)

    let a = randInt(2, 49, rng)
    let b = randInt(2, 19, rng)
    let c = randInt(2, 19, rng)

    if (op1 === '÷') {
      b = randInt(2, 12, rng)
      a = b * randInt(2, 15, rng)
    }
    if (op2 === '÷') {
      c = randInt(2, 9, rng)
      if (op1 === '×') {
        b = c * randInt(2, 6, rng)
      } else if (op1 !== '÷') {
        b = c * randInt(2, 12, rng)
      }
    }

    const lhs = `${a}${op1}${b}${op2}${c}`
    if (lhs.length >= 8) return null
    const evalRes = evaluateClassicExpression([...lhs])
    if (!evalRes || evalRes.d !== 1n) return null
    const val = Number(evalRes.n)
    if (val < 1 || val > 99999) return null
    const candidate = `${lhs}=${val}`
    if (candidate.length === CLASSIC_LENGTH) return candidate
    return null
  }

  // Style 4: Both sides are expressions (e.g. 3×4=2×6, 8+7=5×3)
  const op1 = pick(['+', '−', '×', '÷'] as const, rng)
  const op2 = pick(['+', '−', '×'] as const, rng)
  let a = randInt(2, 25, rng)
  let b = randInt(2, 15, rng)
  if (op1 === '÷') {
    b = randInt(2, 9, rng)
    a = b * randInt(2, 12, rng)
  }
  const lhs = `${a}${op1}${b}`
  const lhsVal = evaluateClassicExpression([...lhs])
  if (!lhsVal || lhsVal.d !== 1n) return null
  const target = Number(lhsVal.n)
  if (target < 4 || target > 99) return null

  const remLen = CLASSIC_LENGTH - lhs.length - 1
  if (remLen < 3 || remLen > 5) return null

  if (op2 === '×') {
    const factors: number[] = []
    for (let f = 2; f * f <= target; f++) {
      if (target % f === 0) factors.push(f)
    }
    if (factors.length === 0) return null
    const f1 = pick(factors, rng)
    const f2 = target / f1
    if (f1 === a && f2 === b) return null
    if (f1 === b && f2 === a) return null
    const candidate = `${lhs}=${f1}×${f2}`
    if (candidate.length === CLASSIC_LENGTH) return candidate
    return null
  }
  if (op2 === '+') {
    const c = randInt(2, target - 2, rng)
    const d = target - c
    if (op1 === '+' && ((c === a && d === b) || (c === b && d === a))) return null
    const candidate = `${lhs}=${c}+${d}`
    if (candidate.length === CLASSIC_LENGTH) return candidate
    return null
  }
  // op2 === '−'
  const d = randInt(2, 25, rng)
  const c = target + d
  if (op1 === '−' && c === a && d === b) return null
  const candidate = `${lhs}=${c}−${d}`
  if (candidate.length === CLASSIC_LENGTH) return candidate
  return null
}

/**
 * Generate a 9-cell classic puzzle strictly matching reference site constraints.
 */
export function generateClassicPuzzle(rng: () => number = Math.random): Puzzle {
  for (let attempt = 0; attempt < 1500; attempt++) {
    const eq = tryGenerateCandidate(rng)
    if (!eq || eq.length !== CLASSIC_LENGTH) continue
    if (hasNoOp(eq)) continue
    const tokens = [...eq]
    if (countDistinctDigits(tokens) < 3) continue
    const check = validateClassicEquation(tokens)
    if (!check.valid || check.value === undefined) continue
    if (!Number.isInteger(check.value) || check.value < 1 || check.value > 99999) continue

    return {
      id: `classic-${Date.now()}-${Math.floor(rng() * 1e6)}`,
      mode: 'classic',
      subject: 'all',
      unit: '클래식',
      title: '사칙연산과 거듭제곱',
      tokens,
      explanation: `거듭제곱, 곱셈과 나눗셈, 덧셈과 뺄셈 순서로 계산하면 등식이 성립합니다. (${eq})`,
    }
  }

  // Deterministic guaranteed fallback
  const fallback = pick(FALLBACK_CLASSIC_EQUATIONS, rng)
  return {
    id: `classic-fb-${Date.now()}`,
    mode: 'classic',
    subject: 'all',
    unit: '클래식',
    title: '사칙연산과 거듭제곱',
    tokens: [...fallback],
    explanation: `거듭제곱, 곱셈과 나눗셈, 덧셈과 뺄셈 순서로 계산하면 등식이 성립합니다. (${fallback})`,
  }
}
