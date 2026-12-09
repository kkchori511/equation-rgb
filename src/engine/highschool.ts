import rawSpec from '../../docs/curriculum-spec.json'
import type { Puzzle, SubjectId, SubjectMeta, TokenKeyGroup } from './types'

type ConcreteSubjectId = Exclude<SubjectId, 'all'>

interface RawSubject {
  id: ConcreteSubjectId
  name: string
  category: string
  keypad: {
    digits: string[]
    symbols: string[]
    tokenCount: number
  }
  units: { id: string; name: string; topics: string[] }[]
  recommendedTokenLength: number
  availableTokenLengths: number[]
  templateCount: number
  variantCount: number
}

interface RawTemplate {
  id: string
  subject: ConcreteSubjectId
  unitId: string
  unit: string
  title: string
  tokenLength: number
  pattern: string[]
  exampleTokens: string[]
  constraints: {
    parameterOrder: string[]
    allowedTuples: (string | number)[][]
    math: string
  }
  given?: string
  hint?: string
  explanation?: string
}

interface RawSpec {
  subjects: RawSubject[]
  templates: RawTemplate[]
}

const SPEC = rawSpec as RawSpec

const SUBJECT_STYLES: Record<ConcreteSubjectId, { color: string; softBg: string; badge: string }> = {
  'common-1': { color: '#204da2', softBg: '#e8f0ff', badge: '공통' },
  'common-2': { color: '#175d82', softBg: '#dfeffd', badge: '공통' },
  algebra: { color: '#5b4296', softBg: '#ece9fc', badge: '일반선택' },
  'calculus-1': { color: '#11695b', softBg: '#e0f6f3', badge: '일반선택' },
  probability: { color: '#784c13', softBg: '#f8ecda', badge: '일반선택' },
  'calculus-2': { color: '#1d634b', softBg: '#e5f2ec', badge: '진로선택' },
  geometry: { color: '#713a7d', softBg: '#f1e9f5', badge: '진로선택' },
}

export const SUBJECTS: SubjectMeta[] = SPEC.subjects.map((s) => {
  const st = SUBJECT_STYLES[s.id]
  const minLen = Math.min(...s.availableTokenLengths)
  const maxLen = Math.max(...s.availableTokenLengths)
  return {
    id: s.id,
    name: s.name,
    category: s.category,
    color: st.color,
    softBg: st.softBg,
    badge: st.badge,
    description: s.units.map((u) => u.name).join(', '),
    recommendedLength: `${minLen}~${maxLen}칸 (권장 ${s.recommendedTokenLength}칸)`,
    recommendedTokenLength: s.recommendedTokenLength,
    availableTokenLengths: s.availableTokenLengths,
    templateCount: s.templateCount,
    variantCount: s.variantCount,
  }
})

const SUBJECT_BY_ID = new Map<ConcreteSubjectId, RawSubject>(
  SPEC.subjects.map((s) => [s.id, s]),
)

const BASIC_OPS = new Set(['+', '−', '×', '÷', '/', '=', '^', '(', ')', ',', '<', '>', '≤', '≥'])

/**
 * Build structured keypad groups for a High School Math subject.
 * Groups tokens into: 숫자 / 기본 연산·괄호 / 교과 기호·변수 for fast mobile & desktop input.
 */
export function getHighSchoolKeyGroups(subject: SubjectId): TokenKeyGroup[] {
  const concreteId: ConcreteSubjectId = subject === 'all' ? 'common-2' : subject
  const meta = SUBJECT_BY_ID.get(concreteId) ?? SPEC.subjects[0]
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']
  const ops: string[] = []
  const extras: string[] = []

  for (const sym of meta.keypad.symbols) {
    if (BASIC_OPS.has(sym)) {
      ops.push(sym)
    } else {
      extras.push(sym)
    }
  }

  return [
    { label: '숫자', tokens: digits },
    { label: '연산 기호와 괄호', tokens: ops },
    { label: `${meta.name} 전용 기호`, tokens: extras },
  ]
}

export function getSubjectMeta(id: SubjectId): SubjectMeta | undefined {
  if (id === 'all') return undefined
  return SUBJECTS.find((s) => s.id === id)
}

function buildParamMap(template: RawTemplate, tuple: readonly (string | number)[]): Record<string, string> {
  const out: Record<string, string> = {}
  template.constraints.parameterOrder.forEach((param, idx) => {
    out[param] = String(tuple[idx])
  })
  return out
}

function expandTemplate(template: RawTemplate, params: Record<string, string>): string[] {
  return template.pattern.map((tok) => {
    if (tok.startsWith('$')) {
      const key = tok.slice(1)
      if (key in params) return params[key]
    }
    return tok
  })
}

function interpolateGiven(text: string | undefined, params: Record<string, string>): string | undefined {
  if (!text) return undefined
  let out = text
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll(`{${k}}`, v)
  }
  return out
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)]
}

/**
 * Stratified uniform generation following curriculum-2022.md:
 * subject -> unit -> template -> valid parameter tuple.
 */
export function generateHighSchoolPuzzle(
  subject: SubjectId,
  rng: () => number = Math.random,
  excludeTemplateId?: string,
  exactLength?: number,
): Puzzle {
  const chosenSubject: ConcreteSubjectId =
    subject === 'all' ? pick(SPEC.subjects, rng).id : subject

  let subjectTemplates = SPEC.templates.filter((t) => t.subject === chosenSubject)
  if (exactLength !== undefined) {
    const lenMatched = subjectTemplates.filter((t) => t.tokenLength === exactLength)
    if (lenMatched.length > 0) subjectTemplates = lenMatched
  }
  const unitIds = [...new Set(subjectTemplates.map((t) => t.unitId))]
  const chosenUnit = pick(unitIds, rng)

  let pool = subjectTemplates.filter((t) => t.unitId === chosenUnit)
  if (pool.length > 1 && excludeTemplateId) {
    const filtered = pool.filter((t) => t.id !== excludeTemplateId)
    if (filtered.length > 0) pool = filtered
  }

  const template = pick(pool, rng)
  const tuple = pick(template.constraints.allowedTuples, rng)
  const params = buildParamMap(template, tuple)
  const tokens = expandTemplate(template, params)
  const subName = SUBJECT_BY_ID.get(template.subject)?.name ?? template.subject

  return {
    id: `${template.id}-${Date.now()}-${Math.floor(rng() * 1e5)}`,
    mode: 'highschool',
    subject: template.subject,
    unit: `${subName} / ${template.unit}`,
    title: template.title,
    tokens,
    given: interpolateGiven(template.given, params),
    hint: interpolateGiven(template.hint, params),
    explanation: interpolateGiven(template.explanation, params),
  }
}

export const TOTAL_HS_TEMPLATES = SPEC.templates.length
export const TOTAL_HS_VARIANTS = SPEC.subjects.reduce((acc, s) => acc + s.variantCount, 0)

const RELATION_OPS = new Set(['=', '<', '>', '~'])
const STRICT_BINARY_OPS = new Set(['+', '×', '÷', '/', '^', '_', '=', '<', '>', ',', '·', '∩', '∪', '|', '~'])
const ALL_OPS = new Set([...STRICT_BINARY_OPS, '−'])
const PREFIX_OPS = new Set([
  'lim(x→0)',
  'lim(x→∞)',
  'lim(n→0)',
  'lim(n→∞)',
  'Σ(k=1..n)',
  'Σ(n=1..∞)',
  'd/dx',
  '∫',
  '√',
  'sin',
  'cos',
  'tan',
  'log',
  'ln',
])
const ALLOW_UNARY_MINUS_AFTER = new Set([
  '(',
  '=',
  '<',
  '>',
  ',',
  '^',
  '{',
  '~',
  'lim(x→0)',
  'lim(x→∞)',
  'lim(n→0)',
  'lim(n→∞)',
  'Σ(k=1..n)',
  'Σ(n=1..∞)',
  'd/dx',
  '∫',
])

function evalSimpleNumeric(tokens: readonly string[]): number | null {
  if (tokens.length === 0) return null
  // Only evaluate purely numeric expressions (digits + basic arithmetic ops + parens)
  const parts: string[] = []
  let i = 0
  while (i < tokens.length) {
    const t = tokens[i]
    if (t >= '0' && t <= '9') {
      let num = t
      while (i + 1 < tokens.length && tokens[i + 1] >= '0' && tokens[i + 1] <= '9') {
        i++
        num += tokens[i]
      }
      parts.push(num)
    } else if (t === '+' || t === '/' || t === '(' || t === ')') {
      parts.push(t)
    } else if (t === '−') {
      parts.push('-')
    } else if (t === '×') {
      parts.push('*')
    } else if (t === '÷') {
      parts.push('/')
    } else if (t === '^') {
      parts.push('**')
    } else {
      return null
    }
    i++
  }

  let pos = 0
  const parseExpr = (): number | null => {
    let left = parseTerm()
    if (left === null) return null
    while (pos < parts.length && (parts[pos] === '+' || parts[pos] === '-')) {
      const op = parts[pos++]
      const right = parseTerm()
      if (right === null) return null
      left = op === '+' ? left + right : left - right
    }
    return left
  }
  const parseTerm = (): number | null => {
    let left = parsePower()
    if (left === null) return null
    while (pos < parts.length && (parts[pos] === '*' || parts[pos] === '/')) {
      const op = parts[pos++]
      const right = parsePower()
      if (right === null) return null
      if (op === '/' && right === 0) return null
      left = op === '*' ? left * right : left / right
    }
    return left
  }
  const parsePower = (): number | null => {
    const base = parseUnary()
    if (base === null) return null
    if (pos < parts.length && parts[pos] === '**') {
      pos++
      const exp = parsePower()
      if (exp === null) return null
      return Math.pow(base, exp)
    }
    return base
  }
  const parseUnary = (): number | null => {
    if (pos < parts.length && parts[pos] === '-') {
      pos++
      const val = parseUnary()
      return val === null ? null : -val
    }
    return parsePrimary()
  }
  const parsePrimary = (): number | null => {
    if (pos >= parts.length) return null
    const tok = parts[pos]
    if (tok === '(') {
      pos++
      const val = parseExpr()
      if (val === null || parts[pos] !== ')') return null
      pos++
      return val
    }
    if (/^\d+$/.test(tok)) {
      pos++
      return Number(tok)
    }
    return null
  }

  const result = parseExpr()
  if (result === null || pos !== parts.length || !Number.isFinite(result)) return null
  return result
}

/**
 * Syntax validator for custom High School Math equations (Direct 출제 / 1:1 Duel).
 * Prevents junk token strings while allowing authentic identities, geometric equations,
 * calculus expressions, set/probability formulas, and inequalities.
 */
export function validateHighSchoolSyntax(
  tokens: readonly string[],
  subject: Exclude<SubjectId, 'all'>,
  exactLength?: number,
): { valid: boolean; reason?: string } {
  if (exactLength !== undefined) {
    if (tokens.length !== exactLength) {
      return { valid: false, reason: `정확히 ${exactLength}칸으로 입력해 주세요.` }
    }
  } else if (tokens.length < 9 || tokens.length > 13) {
    return { valid: false, reason: '고등수학 수식은 9~13칸 범위여야 합니다.' }
  }

  const allowed = new Set(getHighSchoolKeyGroups(subject).flatMap((g) => g.tokens))
  for (const t of tokens) {
    if (!allowed.has(t)) {
      return { valid: false, reason: `"${t}" 기호는 선택한 과목 키패드에 없습니다.` }
    }
  }

  if (!tokens.some((t) => RELATION_OPS.has(t))) {
    return { valid: false, reason: '등호(=), 부등호(<) 또는 분포 기호(~)가 하나 이상 필요합니다.' }
  }

  const first = tokens[0]
  const last = tokens[tokens.length - 1]
  if (STRICT_BINARY_OPS.has(first) || first === ')' || first === '}' || first === '′') {
    return { valid: false, reason: `수식이 "${first}" 기호로 시작할 수 없습니다.` }
  }
  if (ALL_OPS.has(last) || last === '(' || last === '{' || PREFIX_OPS.has(last)) {
    return { valid: false, reason: `수식이 "${last}" 기호로 끝날 수 없습니다.` }
  }

  const bracketStack: ('(' | '{')[] = []
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i]
    const prev = i > 0 ? tokens[i - 1] : null
    const next = i + 1 < tokens.length ? tokens[i + 1] : null

    if (cur === '(') {
      bracketStack.push('(')
      if (next === ')') return { valid: false, reason: '빈 괄호 ()는 사용할 수 없습니다.' }
    } else if (cur === ')') {
      if (bracketStack.pop() !== '(') {
        return { valid: false, reason: '소괄호 ( )의 짝이 맞지 않습니다.' }
      }
    } else if (cur === '{') {
      bracketStack.push('{')
      if (next === '}') return { valid: false, reason: '빈 중괄호 {}는 사용할 수 없습니다.' }
    } else if (cur === '}') {
      if (bracketStack.pop() !== '{') {
        return { valid: false, reason: '중괄호 { }의 짝이 맞지 않습니다.' }
      }
    }

    // Disallow consecutive binary operators (allow unary minus after '(', '=', ',', etc.)
    if (prev !== null) {
      if (STRICT_BINARY_OPS.has(prev) && STRICT_BINARY_OPS.has(cur)) {
        return { valid: false, reason: `연산 기호 "${prev}${cur}"가 연속으로 올 수 없습니다.` }
      }
      if (prev === '−' && ALL_OPS.has(cur)) {
        return { valid: false, reason: `연산 기호 "${prev}${cur}"가 연속으로 올 수 없습니다.` }
      }
      if (cur === '−' && STRICT_BINARY_OPS.has(prev) && !ALLOW_UNARY_MINUS_AFTER.has(prev)) {
        return { valid: false, reason: `연산 기호 "${prev}${cur}"가 연속으로 올 수 없습니다.` }
      }
    }

    // Reject division by standalone zero (/0 not followed by another digit)
    if ((cur === '/' || cur === '÷') && next === '0') {
      const afterNext = i + 2 < tokens.length ? tokens[i + 2] : null
      if (!afterNext || !(afterNext >= '0' && afterNext <= '9')) {
        return { valid: false, reason: '0으로 나누는 식(/0)은 출제할 수 없습니다.' }
      }
    }

    // Reject leading zero in multi-digit integers (e.g., 07)
    if (cur === '0' && next && next >= '0' && next <= '9') {
      const prevIsDigit = prev !== null && prev >= '0' && prev <= '9'
      if (!prevIsDigit) {
        return { valid: false, reason: '0으로 시작하는 두 자리 이상의 수(예: 07)는 사용할 수 없습니다.' }
      }
    }

    // Validate subscript (_) usage: only for log_b(...) and sequence a_n / a_(...)
    if (cur === '_') {
      if (prev !== 'log' && prev !== 'a') {
        return { valid: false, reason: '아래첨자(_)는 log 또는 수열 a 뒤에만 사용할 수 있습니다.' }
      }
      if (prev === 'a') {
        const validSeqSub =
          next === 'n' || next === 'k' || next === '(' || (next !== null && next >= '1' && next <= '9')
        if (!validSeqSub) {
          return { valid: false, reason: '수열 아래첨자는 n, k, 자연수 또는 괄호 식이어야 합니다.' }
        }
      }
    }

    // Validate log_b(arg) structure and numeric domain constraints (base > 0, base != 1, arg > 0)
    if (cur === 'log') {
      if (next !== '_') {
        return { valid: false, reason: '로그는 밑을 아래첨자로 붙여 log_b(x) 형식으로 입력해 주세요.' }
      }
      let j = i + 2
      const baseTokens: string[] = []
      while (j < tokens.length && tokens[j] >= '0' && tokens[j] <= '9') {
        baseTokens.push(tokens[j])
        j++
      }
      if (baseTokens.length === 0 && j < tokens.length && (tokens[j] === 'a' || tokens[j] === 'n')) {
        baseTokens.push(tokens[j])
        j++
      }
      if (baseTokens.length === 0 || tokens[j] !== '(') {
        return { valid: false, reason: '로그는 log_밑(진수) 형식이어야 합니다.' }
      }
      const baseVal = evalSimpleNumeric(baseTokens)
      if (baseVal !== null && (baseVal <= 0 || baseVal === 1)) {
        return { valid: false, reason: '로그의 밑은 1이 아닌 양수여야 합니다.' }
      }
      // Find matching closing paren for log argument
      let depth = 1
      let k = j + 1
      while (k < tokens.length && depth > 0) {
        if (tokens[k] === '(') depth++
        else if (tokens[k] === ')') depth--
        k++
      }
      if (depth === 0) {
        const argTokens = tokens.slice(j + 1, k - 1)
        const argVal = evalSimpleNumeric(argTokens)
        if (argVal !== null && argVal <= 0) {
          return { valid: false, reason: '로그의 진수는 0보다 커야 합니다.' }
        }
      }
    }
  }

  if (bracketStack.length !== 0) {
    const unclosed = bracketStack[bracketStack.length - 1]
    return {
      valid: false,
      reason: unclosed === '(' ? '소괄호 ( )의 짝이 맞지 않습니다.' : '중괄호 { }의 짝이 맞지 않습니다.',
    }
  }

  // Require dx after integral sign ∫
  const firstInt = tokens.indexOf('∫')
  if (firstInt !== -1) {
    const dxIdx = tokens.indexOf('dx', firstInt + 1)
    if (dxIdx === -1) {
      return { valid: false, reason: '적분 기호(∫) 뒤에는 dx가 필요합니다.' }
    }
  }

  // Strict structural validation for probability distribution notation (~)
  const tildeIndices = tokens.reduce<number[]>((acc, t, idx) => {
    if (t === '~') acc.push(idx)
    return acc
  }, [])
  if (tildeIndices.length > 1) {
    return { valid: false, reason: '분포 기호(~)는 수식에 한 번만 사용할 수 있습니다.' }
  }
  if (tildeIndices.length === 1) {
    const ti = tildeIndices[0]
    const dist = tokens[ti + 1]
    if (
      ti !== 1 ||
      tokens[0] !== 'X' ||
      (dist !== 'B' && dist !== 'N') ||
      tokens[ti + 2] !== '(' ||
      tokens[tokens.length - 1] !== ')'
    ) {
      return {
        valid: false,
        reason: '분포 표기는 X ~ B(n, p) 또는 X ~ N(m, σ²) 형식이어야 합니다.',
      }
    }
    // Verify outer distribution parentheses stay open until the very last token & find single top-level comma
    let depth = 0
    const topCommas: number[] = []
    for (let idx = ti + 2; idx < tokens.length; idx++) {
      if (tokens[idx] === '(') depth++
      else if (tokens[idx] === ')') {
        depth--
        if (depth === 0 && idx !== tokens.length - 1) {
          return { valid: false, reason: '분포 표기 X ~ B(…)/N(…) 뒤에 다른 식을 이어 붙일 수 없습니다.' }
        }
      } else if (tokens[idx] === ',' && depth === 1) {
        topCommas.push(idx)
      }
    }
    if (topCommas.length !== 1) {
      return { valid: false, reason: '분포 괄호 안에는 쉼표(,)로 구분된 두 값이 필요합니다.' }
    }
    const commaPos = topCommas[0]
    const firstArg = tokens.slice(ti + 3, commaPos)
    const secondArg = tokens.slice(commaPos + 1, tokens.length - 1)
    if (firstArg.length === 0 || secondArg.length === 0) {
      return { valid: false, reason: '분포 괄호 안의 두 모수를 모두 입력해 주세요.' }
    }

    const v1 = evalSimpleNumeric(firstArg)
    const v2 = evalSimpleNumeric(secondArg)
    if (dist === 'N' && v2 !== null && v2 <= 0) {
      return { valid: false, reason: '정규분포의 분산은 0보다 커야 합니다.' }
    }
    if (dist === 'B') {
      if (v1 !== null && (!Number.isInteger(v1) || v1 < 1)) {
        return { valid: false, reason: '이항분포의 시행 횟수는 1 이상의 정수여야 합니다.' }
      }
      if (v2 !== null && (v2 < 0 || v2 > 1)) {
        return { valid: false, reason: '이항분포의 성공 확률은 0 이상 1 이하여야 합니다.' }
      }
    }
  }

  // Reject pure-constant false equations (e.g., 1+2+3=123) when all sides are purely numeric
  if (tokens.includes('=') && !tokens.includes('<') && !tokens.includes('>') && !tokens.includes('~')) {
    const sides: string[][] = []
    let start = 0
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i] === '=') {
        sides.push(tokens.slice(start, i))
        start = i + 1
      }
    }
    sides.push(tokens.slice(start))
    const evaluated = sides.map((s) => evalSimpleNumeric(s))
    if (evaluated.every((v): v is number => v !== null && Number.isFinite(v))) {
      for (let i = 1; i < evaluated.length; i++) {
        if (Math.abs(evaluated[0] - evaluated[i]) > 1e-9) {
          return { valid: false, reason: '상수 등식의 양변 계산 결과가 같지 않습니다.' }
        }
      }
    }
  }

  return { valid: true }
}

/** Enumerate all pre-verified curriculum instances (used by test suite). */
export function getAllCurriculumInstances(): {
  id: string
  subject: ConcreteSubjectId
  tokens: string[]
}[] {
  const out: { id: string; subject: ConcreteSubjectId; tokens: string[] }[] = []
  for (const t of SPEC.templates) {
    for (const tup of t.constraints.allowedTuples) {
      const params = buildParamMap(t, tup)
      out.push({ id: t.id, subject: t.subject, tokens: expandTemplate(t, params) })
    }
  }
  return out
}
