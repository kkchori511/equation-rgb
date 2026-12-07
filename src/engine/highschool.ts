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
    description: s.units.map((u) => u.name).join(' · '),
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
    { label: '연산 · 괄호', tokens: ops },
    { label: `${meta.name} 기호 · 변수`, tokens: extras },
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
    unit: `${subName} · ${template.unit}`,
    title: template.title,
    tokens,
    given: interpolateGiven(template.given, params),
    hint: template.hint,
    explanation: template.explanation,
  }
}

export const TOTAL_HS_TEMPLATES = SPEC.templates.length
export const TOTAL_HS_VARIANTS = SPEC.subjects.reduce((acc, s) => acc + s.variantCount, 0)

const RELATION_OPS = new Set(['=', '<', '>'])
const STRICT_BINARY_OPS = new Set(['+', '×', '÷', '/', '^', '=', '<', '>', ',', '·', '∩', '∪', '|'])
const ALL_OPS = new Set([...STRICT_BINARY_OPS, '−'])
const ALLOW_UNARY_MINUS_AFTER = new Set(['(', '=', '<', '>', ',', '→', '^', '{'])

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
    return { valid: false, reason: '등호(=) 또는 부등호(<)가 하나 이상 필요합니다.' }
  }

  const first = tokens[0]
  const last = tokens[tokens.length - 1]
  if (STRICT_BINARY_OPS.has(first) || first === ')' || first === '}' || first === '′') {
    return { valid: false, reason: `수식이 "${first}" 기호로 시작할 수 없습니다.` }
  }
  if (ALL_OPS.has(last) || last === '(' || last === '{' || last === '→' || last === '√') {
    return { valid: false, reason: `수식이 "${last}" 기호로 끝날 수 없습니다.` }
  }

  let parenDepth = 0
  let braceDepth = 0
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i]
    const prev = i > 0 ? tokens[i - 1] : null
    const next = i + 1 < tokens.length ? tokens[i + 1] : null

    if (cur === '(') {
      parenDepth++
      if (next === ')') return { valid: false, reason: '빈 괄호 ()는 사용할 수 없습니다.' }
    } else if (cur === ')') {
      parenDepth--
      if (parenDepth < 0) return { valid: false, reason: '닫는 괄호 )의 짝이 맞지 않습니다.' }
    } else if (cur === '{') {
      braceDepth++
      if (next === '}') return { valid: false, reason: '빈 중괄호 {}는 사용할 수 없습니다.' }
    } else if (cur === '}') {
      braceDepth--
      if (braceDepth < 0) return { valid: false, reason: '닫는 중괄호 }의 짝이 맞지 않습니다.' }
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
  }

  if (parenDepth !== 0) return { valid: false, reason: '소괄호 ( )의 짝이 맞지 않습니다.' }
  if (braceDepth !== 0) return { valid: false, reason: '중괄호 { }의 짝이 맞지 않습니다.' }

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
