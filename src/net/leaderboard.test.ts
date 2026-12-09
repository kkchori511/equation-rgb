import { describe, it, expect } from 'vitest'
import {
  CHALLENGE_DURATION_MS,
  LEADERBOARD_TOP_LIMIT,
  formatElapsedPrecision,
  normalizeElapsedMs,
  normalizeLeaderboardEntry,
  sanitizeLeaderboardName,
  sortLeaderboard,
  type LeaderboardEntry,
} from './leaderboard'

describe('leaderboard engine (10-min challenge & 3-puzzle time attack)', () => {
  it('formats elapsed milliseconds cleanly to centiseconds (mm:ss.cc) matching rank precision', () => {
    expect(formatElapsedPrecision(0)).toBe('00:00.00')
    expect(formatElapsedPrecision(9401)).toBe('00:09.40')
    expect(formatElapsedPrecision(9499)).toBe('00:09.50')
    expect(formatElapsedPrecision(65320)).toBe('01:05.32')
    expect(normalizeElapsedMs(9454)).toBe(9450)
  })

  it('sanitizes player names and strictly rejects out-of-range or forged entries (P1-1)', () => {
    expect(sanitizeLeaderboardName('  수학   고수  ')).toBe('수학 고수')
    expect(sanitizeLeaderboardName('가나다라마바사아자차카타파하가나다')).toHaveLength(16)
    // Challenge: 0 solved, >500 solved, or attempts < solved rejected
    expect(
      normalizeLeaderboardEntry('a', 'challenge10m', { name: '학생', solved: 0, attempts: 1 }),
    ).toBeNull()
    expect(
      normalizeLeaderboardEntry('a2', 'challenge10m', { name: '학생', solved: 5, attempts: 4 }),
    ).toBeNull()
    expect(
      normalizeLeaderboardEntry('a3', 'challenge10m', { name: '학생', solved: 501, attempts: 501 }),
    ).toBeNull()
    // Time Attack: solved !== 3, attempts < 3, elapsedMs < 1000 rejected
    expect(
      normalizeLeaderboardEntry('b', 'timeattack3', {
        name: '학생',
        solved: 2,
        elapsedMs: 12000,
        attempts: 3,
      }),
    ).toBeNull()
    expect(
      normalizeLeaderboardEntry('b2', 'timeattack3', {
        name: '학생',
        solved: 4,
        elapsedMs: 12000,
        attempts: 4,
      }),
    ).toBeNull()
    expect(
      normalizeLeaderboardEntry('b3', 'timeattack3', {
        name: '학생',
        solved: 3,
        elapsedMs: 500,
        attempts: 3,
      }),
    ).toBeNull()
    expect(
      normalizeLeaderboardEntry('b4', 'timeattack3', {
        name: '학생',
        solved: 3,
        elapsedMs: 12000,
        attempts: 2,
      }),
    ).toBeNull()

    const valid = normalizeLeaderboardEntry('c', 'timeattack3', {
      name: '학생',
      solved: 3,
      elapsedMs: 42304,
      attempts: 9,
      createdAt: 100,
    })
    expect(valid?.elapsedMs).toBe(42300)
  })

  it('ranks 10-min challenge by solved DESC, attempts ASC, createdAt ASC and caps strictly at top 10', () => {
    const entries: LeaderboardEntry[] = Array.from({ length: 14 }, (_, idx) => ({
      id: `c-${idx}`,
      mode: 'challenge10m',
      name: `학생${idx + 1}`,
      solved: idx === 12 ? 8 : idx === 13 ? 8 : (idx % 7) + 1,
      elapsedMs: CHALLENGE_DURATION_MS,
      attempts: idx === 12 ? 25 : idx === 13 ? 21 : 30 - idx,
      createdAt: 1000 + idx,
    }))
    const top = sortLeaderboard('challenge10m', entries)
    expect(top).toHaveLength(LEADERBOARD_TOP_LIMIT)
    expect(top[0].id).toBe('c-13') // 8 solved, 21 attempts beats 25 attempts
    expect(top[1].id).toBe('c-12')
  })

  it('ranks 3-puzzle time attack by elapsedMs ASC, attempts ASC, createdAt ASC and caps strictly at top 10', () => {
    const entries: LeaderboardEntry[] = Array.from({ length: 13 }, (_, idx) => ({
      id: `t-${idx}`,
      mode: 'timeattack3',
      name: `도전자${idx + 1}`,
      solved: 3,
      elapsedMs: idx === 11 ? 31_200 : idx === 12 ? 31_200 : 40_000 + idx * 1000,
      attempts: idx === 11 ? 10 : idx === 12 ? 8 : 12,
      createdAt: 2000 + idx,
    }))
    const top = sortLeaderboard('timeattack3', entries)
    expect(top).toHaveLength(LEADERBOARD_TOP_LIMIT)
    expect(top[0].id).toBe('t-12') // 31.20s with 8 attempts beats 10 attempts
    expect(top[1].id).toBe('t-11')
  })
})
