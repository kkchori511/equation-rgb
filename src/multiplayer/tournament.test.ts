import { describe, it, expect } from 'vitest'
import {
  generateTournamentBracket,
  completeTournamentMatch,
  calculateClassroomScore,
  aggregateClassStandings,
} from './tournament'
import type { PlayerProgress } from './types'

describe('tournament bracket generator', () => {
  it('handles power-of-two participant counts (4 players)', () => {
    const b = generateTournamentBracket([
      { id: 'p1', name: '1반' },
      { id: 'p2', name: '2반' },
      { id: 'p3', name: '3반' },
      { id: 'p4', name: '4반' },
    ])
    expect(b.totalRounds).toBe(2)
    expect(b.matches.length).toBe(3)
    const r0 = b.matches.filter((m) => m.round === 0)
    expect(r0.every((m) => m.status === 'ready' && !m.isBye)).toBe(true)

    let next = completeTournamentMatch(b, 'r0-m0', 'p1')
    next = completeTournamentMatch(next, 'r0-m1', 'p4')
    const finalMatch = next.matches.find((m) => m.id === 'r1-m0')!
    expect(finalMatch.status).toBe('ready')
    expect(finalMatch.playerAId).toBe('p1')
    expect(finalMatch.playerBId).toBe('p4')

    next = completeTournamentMatch(next, 'r1-m0', 'p4')
    expect(next.championId).toBe('p4')
  })

  it('auto-advances BYEs cleanly for non-power-of-two counts (6 players)', () => {
    const b = generateTournamentBracket(
      Array.from({ length: 6 }, (_, i) => ({ id: `p${i + 1}`, name: `팀${i + 1}` })),
    )
    expect(b.totalRounds).toBe(3) // padded to 8
    const r0 = b.matches.filter((m) => m.round === 0)
    expect(r0.filter((m) => m.isBye).length).toBe(2)
    expect(r0.filter((m) => m.status === 'ready').length).toBe(2)
    // Both BYE winners (p1, p2) meet in r1-m0 immediately as ready
    const r1m0 = b.matches.find((m) => m.id === 'r1-m0')!
    expect(r1m0.playerAId).toBe('p1')
    expect(r1m0.playerBId).toBe('p2')
    expect(r1m0.status).toBe('ready')
  })
})

describe('classroom scoring & class standings', () => {
  it('awards higher score to faster earlier solver', () => {
    const first = calculateClassroomScore({ rank: 1, elapsedMs: 25_000, timeLimitSec: 180, attempts: 3 })
    const second = calculateClassroomScore({ rank: 2, elapsedMs: 40_000, timeLimitSec: 180, attempts: 3 })
    const third = calculateClassroomScore({ rank: 3, elapsedMs: 90_000, timeLimitSec: 180, attempts: 6 })
    expect(first).toBeGreaterThan(second)
    expect(second).toBeGreaterThan(third)
  })

  it('aggregates class standings sorted by totalScore', () => {
    const mk = (id: string, team: string, totalScore: number, solved: boolean): PlayerProgress => ({
      playerId: id,
      name: id,
      team,
      role: 'player',
      connected: true,
      totalScore,
      roundScore: totalScore,
      rows: [],
      solvedAt: solved ? 1000 : null,
      solveRank: solved ? 1 : null,
    })
    const standings = aggregateClassStandings([
      mk('a', '1반', 1500, true),
      mk('b', '1반', 1200, true),
      mk('c', '2반', 1800, true),
    ])
    expect(standings[0].team).toBe('1반')
    expect(standings[0].totalScore).toBe(2700)
    expect(standings[1].team).toBe('2반')
    expect(standings[1].avgScore).toBe(1800)
  })
})
