import type { ReactNode } from 'react'

const LIMIT_MAP: Record<string, { varName: string; target: string; aria: string }> = {
  'lim(x→0)': { varName: 'x', target: '0', aria: '리미트 x가 0으로 갈 때' },
  'lim(x→∞)': { varName: 'x', target: '∞', aria: '리미트 x가 무한대로 갈 때' },
  'lim(n→0)': { varName: 'n', target: '0', aria: '리미트 n이 0으로 갈 때' },
  'lim(n→∞)': { varName: 'n', target: '∞', aria: '리미트 n이 무한대로 갈 때' },
}

const SIGMA_MAP: Record<string, { top: string; bottomVar: string; aria: string }> = {
  'Σ(k=1..n)': { top: 'n', bottomVar: 'k', aria: '시그마 k는 1부터 n까지' },
  'Σ(n=1..∞)': { top: '∞', bottomVar: 'n', aria: '시그마 n은 1부터 무한대까지' },
}

const VECTOR_MAP: Record<string, { letter: string; aria: string }> = {
  'x⃗': { letter: 'x', aria: '벡터 x' },
  'y⃗': { letter: 'y', aria: '벡터 y' },
  'z⃗': { letter: 'z', aria: '벡터 z' },
  'u⃗': { letter: 'u', aria: '벡터 u' },
  'v⃗': { letter: 'v', aria: '벡터 v' },
}

const ITALIC_MATH_VARS = new Set([
  'x',
  'y',
  'z',
  'n',
  'k',
  'p',
  'r',
  'm',
  'a',
  'i',
  'e',
  'f',
  'u',
  'v',
])

const SERIF_MATH_UPPER = new Set(['A', 'B', 'C', 'E', 'H', 'N', 'P', 'V', 'X', 'Π', 'Σ'])
const GREEK_ITALIC = new Set(['π', 'σ'])
const ROMAN_FUNC = new Set(['sin', 'cos', 'tan', 'log', 'ln'])

export function isRichToken(token: string): boolean {
  return (
    token in LIMIT_MAP ||
    token in SIGMA_MAP ||
    token in VECTOR_MAP ||
    token === 'd/dx' ||
    token === 'f(x)' ||
    token === 'f⁻¹(x)' ||
    token === 'f′(x)'
  )
}

export function isWideKeyToken(token: string): boolean {
  return (
    token in LIMIT_MAP ||
    token in SIGMA_MAP ||
    token === 'f(x)' ||
    token === 'f⁻¹(x)' ||
    token === 'f′(x)' ||
    token === 'd/dx' ||
    token.length >= 3
  )
}

export function getTokenAriaLabel(token: string): string {
  if (!token) return '빈 칸'
  if (token in LIMIT_MAP) return LIMIT_MAP[token].aria
  if (token in SIGMA_MAP) return SIGMA_MAP[token].aria
  if (token in VECTOR_MAP) return VECTOR_MAP[token].aria
  if (token === 'd/dx') return 'x에 대한 미분 d/dx'
  if (token === 'f(x)') return '함수 f(x)'
  if (token === 'f⁻¹(x)') return '역함수 f 인버스 x'
  if (token === 'f′(x)') return '도함수 f 프라임 x'
  if (token === '×') return '곱하기'
  if (token === '−') return '빼기'
  if (token === '÷') return '나누기'
  if (token === '·') return '내적'
  if (token === '~') return '분포 기호 물결'
  if (token === '_') return '아래첨자'
  return token
}

export function getTokenSizeClass(token: string): string {
  if (!token) return ''
  if (token in LIMIT_MAP || token in SIGMA_MAP || token === 'd/dx') return 'tile-tok-rich'
  if (token === 'f⁻¹(x)' || token === 'f′(x)' || token === 'f(x)') return 'tile-tok-fn'
  if (token in VECTOR_MAP) return 'tile-tok-vec'
  if (token.length >= 3) return 'tile-tok-sm'
  if (token.length === 2) return 'tile-tok-md'
  return ''
}

export function MathToken({ token }: { token: string }): ReactNode {
  if (!token) return null

  if (token in LIMIT_MAP) {
    const lim = LIMIT_MAP[token]
    return (
      <span className="mt-lim" aria-hidden="true">
        <span className="mt-lim-word">lim</span>
        <span className="mt-lim-sub">
          <span className="mt-var">{lim.varName}</span>→{lim.target}
        </span>
      </span>
    )
  }

  if (token in SIGMA_MAP) {
    const sig = SIGMA_MAP[token]
    return (
      <span className="mt-sigma" aria-hidden="true">
        <span className={`mt-sigma-top ${sig.top === 'n' ? 'mt-var' : ''}`}>{sig.top}</span>
        <span className="mt-sigma-glyph">∑</span>
        <span className="mt-sigma-bot">
          <span className="mt-var">{sig.bottomVar}</span>=1
        </span>
      </span>
    )
  }

  if (token === 'd/dx') {
    return (
      <span className="mt-frac" aria-hidden="true">
        <span className="mt-frac-num">
          <span className="mt-var">d</span>
        </span>
        <span className="mt-frac-bar" />
        <span className="mt-frac-den">
          <span className="mt-var">d</span>
          <span className="mt-var">x</span>
        </span>
      </span>
    )
  }

  if (token in VECTOR_MAP) {
    const vec = VECTOR_MAP[token]
    return (
      <span className="mt-vec" aria-hidden="true">
        <span className="mt-vec-arrow">→</span>
        <span className="mt-vec-base">{vec.letter}</span>
      </span>
    )
  }

  if (token === 'f(x)') {
    return (
      <span className="mt-fn" aria-hidden="true">
        <span className="mt-var mt-fn-f">f</span>
        <span className="mt-fn-arg">
          (<span className="mt-var">x</span>)
        </span>
      </span>
    )
  }

  if (token === 'f⁻¹(x)') {
    return (
      <span className="mt-fn mt-fn-inv" aria-hidden="true">
        <span className="mt-var mt-fn-f">f</span>
        <sup className="mt-sup">−1</sup>
        <span className="mt-fn-arg">
          (<span className="mt-var">x</span>)
        </span>
      </span>
    )
  }

  if (token === 'f′(x)') {
    return (
      <span className="mt-fn mt-fn-prime" aria-hidden="true">
        <span className="mt-var mt-fn-f">f</span>
        <span className="mt-prime">′</span>
        <span className="mt-fn-arg">
          (<span className="mt-var">x</span>)
        </span>
      </span>
    )
  }

  if (token === 'dx') {
    return (
      <span className="mt-dx" aria-hidden="true">
        <span className="mt-var">d</span>
        <span className="mt-var">x</span>
      </span>
    )
  }

  if (token === '×') {
    return (
      <span className="mt-times" aria-hidden="true">
        ×
      </span>
    )
  }

  if (token === '~') {
    return (
      <span className="mt-roman" aria-hidden="true">
        ∼
      </span>
    )
  }

  if (ITALIC_MATH_VARS.has(token)) {
    return (
      <span className="mt-var" aria-hidden="true">
        {token}
      </span>
    )
  }

  if (GREEK_ITALIC.has(token)) {
    return (
      <span className="mt-greek" aria-hidden="true">
        {token}
      </span>
    )
  }

  if (SERIF_MATH_UPPER.has(token)) {
    return (
      <span className="mt-upper" aria-hidden="true">
        {token}
      </span>
    )
  }

  if (ROMAN_FUNC.has(token)) {
    return (
      <span className="mt-roman" aria-hidden="true">
        {token}
      </span>
    )
  }

  return token
}

export function MathEquation({ tokens }: { tokens: readonly string[] }) {
  const spoken = tokens.map(getTokenAriaLabel).join(' ')
  return (
    <span className="mt-equation" role="img" aria-label={spoken}>
      {tokens.map((tok, i) => (
        <span key={i} className="mt-eq-tok">
          <MathToken token={tok} />
        </span>
      ))}
    </span>
  )
}
