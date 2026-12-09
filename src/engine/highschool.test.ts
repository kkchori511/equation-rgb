import { describe, it, expect } from 'vitest'
import {
  SUBJECTS,
  TOTAL_HS_TEMPLATES,
  TOTAL_HS_VARIANTS,
  generateHighSchoolPuzzle,
  getAllCurriculumInstances,
  getHighSchoolKeyGroups,
  validateHighSchoolSyntax,
} from './highschool'

describe('2022 curriculum high school math engine', () => {
  it('loads all 7 official 2022 revised curriculum subjects', () => {
    expect(SUBJECTS.length).toBe(7)
    expect(SUBJECTS.map((s) => s.id)).toEqual([
      'common-1',
      'common-2',
      'algebra',
      'calculus-1',
      'probability',
      'calculus-2',
      'geometry',
    ])
    expect(TOTAL_HS_TEMPLATES).toBeGreaterThanOrEqual(70)
    expect(TOTAL_HS_VARIANTS).toBeGreaterThanOrEqual(1000)
  })

  it('generates valid token puzzles where every token is present in the subject keypad', () => {
    let seed = 1337
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }

    for (const sub of SUBJECTS) {
      const allowed = new Set(getHighSchoolKeyGroups(sub.id).flatMap((g) => g.tokens))
      for (let i = 0; i < 20; i++) {
        const puzzle = generateHighSchoolPuzzle(sub.id, rng)
        expect(puzzle.subject).toBe(sub.id)
        expect(puzzle.tokens.length).toBeGreaterThanOrEqual(9)
        expect(puzzle.tokens.length).toBeLessThanOrEqual(13)
        for (const tok of puzzle.tokens) {
          expect(allowed.has(tok)).toBe(true)
        }
        expect(puzzle.given, `missing given for ${puzzle.id}`).toBeTruthy()
        if (puzzle.given) {
          expect(puzzle.given).not.toMatch(/\{[a-zA-Z0-9_]+\}/)
        }
        if (puzzle.hint) {
          expect(puzzle.hint).not.toMatch(/\{[a-zA-Z0-9_]+\}/)
        }
        if (puzzle.explanation) {
          expect(puzzle.explanation).not.toMatch(/\{[a-zA-Z0-9_]+\}/)
        }
        expect(puzzle.explanation).toBeTruthy()
      }
    }
  })

  it('supports exactLength filtering for fair 1:1 duels across every subject', () => {
    for (const sub of SUBJECTS) {
      for (const len of sub.availableTokenLengths) {
        const p = generateHighSchoolPuzzle(sub.id, Math.random, undefined, len)
        expect(p.subject).toBe(sub.id)
        expect(p.tokens.length).toBe(len)
      }
    }
  })

  it('validates all pre-verified curriculum equations and rejects junk syntax', () => {
    const all = getAllCurriculumInstances()
    expect(all.length).toBeGreaterThanOrEqual(1000)
    for (const item of all) {
      const res = validateHighSchoolSyntax(item.tokens, item.subject, item.tokens.length)
      expect(res.valid, `${item.id}: ${item.tokens.join(' ')} -> ${res.reason ?? ''}`).toBe(true)
    }

    // Junk expressions must be rejected
    expect(validateHighSchoolSyntax([...'+++===123'], 'common-1').valid).toBe(false)
    expect(validateHighSchoolSyntax([...'()=123456'], 'common-1').valid).toBe(false)
    expect(validateHighSchoolSyntax([...'=x+123456'], 'common-1').valid).toBe(false)
    expect(validateHighSchoolSyntax([...'x/0+1=234'], 'common-1').valid).toBe(false)
    expect(validateHighSchoolSyntax(['(', 'x', '+', '1', '=', '2', '3', '4', '5'], 'common-1').valid).toBe(false)
    expect(validateHighSchoolSyntax([...'07+x=1234'], 'common-1').valid).toBe(false)
    // Invalid distribution expressions must be rejected
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '1', '^', '2', ')', '~', '1'], 'probability')
        .valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '0', '^', '2', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '−', '1', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '(', '0', ')', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '1', '−', '1', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'B', '(', '0', ',', '1', '/', '2', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'B', '(', '3', ',', '3', '/', '2', ')'], 'probability').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['X', '~', 'N', '(', '0', ',', '1', ')', '+', '(', '2', ')'], 'probability')
        .valid,
    ).toBe(false)

    // Invalid subscript / log domain / integral dx / crossed brackets must be rejected
    expect(
      validateHighSchoolSyntax(['log', '2', '(', '8', ')', '=', '1', '+', '2'], 'algebra').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['2', '_', '3', '+', '4', '=', '1', '2', '3'], 'algebra').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['a', '_', '√', '2', '=', '1', '+', '2', '3'], 'algebra').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['log', '_', '1', '(', '8', ')', '=', '1', '+', '2'], 'algebra').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['log', '_', '2', '(', '0', ')', '=', '1', '+', '2'], 'algebra').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['∫', '2', 'x', '=', 'x', '^', '2', '+', 'C'], 'calculus-1').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['{', '(', '1', '}', ')', '=', '{', '1', '}'], 'common-2').valid,
    ).toBe(false)
    // Pure-numeric false constant equations must be rejected (v1.4.0 P1-5)
    expect(
      validateHighSchoolSyntax(['1', '+', '2', '+', '3', '=', '1', '2', '3'], 'common-2').valid,
    ).toBe(false)
    expect(
      validateHighSchoolSyntax(['1', '2', '+', '3', '4', '=', '4', '6', '+'], 'common-2').valid,
    ).toBe(false)
  })

  it('supports all-subject random mode covering multiple subjects', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 60; i++) {
      seen.add(generateHighSchoolPuzzle('all').subject)
    }
    expect(seen.size).toBeGreaterThanOrEqual(5)
  })
})
