import { describe, it, expect } from 'vitest'
import { normalizeRoomState, stripUndefinedDeep } from './normalize'
import type { RoomState } from './types'

/** Simulate Firebase RTDB wire serialization: strips null, empty arrays, and empty objects */
function simulateFirebaseReadback(val: unknown): unknown {
  if (val === undefined) throw new Error('Firebase RTDB rejects undefined!')
  if (val === null) return undefined
  if (Array.isArray(val)) {
    const cleaned = val.map(simulateFirebaseReadback).filter((v) => v !== undefined)
    return cleaned.length === 0 ? undefined : cleaned
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const next = simulateFirebaseReadback(v)
      if (next !== undefined) out[k] = next
    }
    return Object.keys(out).length === 0 ? undefined : out
  }
  return val
}

describe('Firebase RTDB serialization & normalization', () => {
  it('strips undefined values cleanly so Firebase set() never rejects', () => {
    const payload = stripUndefinedDeep({
      roomCode: 'ABCD',
      publicPuzzle: {
        id: 'p1',
        mode: 'classic',
        subject: 'all',
        tokenLength: 9,
        given: undefined,
        hint: undefined,
      },
    })
    expect(() => simulateFirebaseReadback(payload)).not.toThrow()
    expect('given' in payload.publicPuzzle).toBe(false)
    expect('hint' in payload.publicPuzzle).toBe(false)
  })

  it('re-hydrates empty arrays, empty maps, and nulls stripped by Firebase RTDB', () => {
    const initial: RoomState = {
      roomCode: 'ABCD',
      format: 'classroom',
      hostId: 'host-1',
      version: 1,
      phase: 'lobby',
      round: 0,
      roundId: 'lobby',
      settings: { mode: 'classic', subject: 'all', timeLimitSec: 180, totalRounds: 5 },
      publicPuzzle: null,
      revealedAnswer: null,
      roundStartedAt: null,
      endsAt: null,
      activeParticipantIds: [],
      broadcasterRevealTokens: false,
      players: {
        'host-1': {
          playerId: 'host-1',
          name: '방장',
          team: '',
          role: 'host',
          connected: true,
          totalScore: 0,
          roundScore: 0,
          rows: [],
          solvedAt: null,
          solveRank: null,
        },
        'p-1': {
          playerId: 'p-1',
          name: '학생1',
          team: '1반',
          role: 'player',
          connected: true,
          totalScore: 0,
          roundScore: 0,
          rows: [],
          solvedAt: null,
          solveRank: null,
        },
      },
      bracket: null,
      duelPublicPuzzles: {},
      duelRevealedAnswers: {},
      updatedAt: 123456,
    }

    const wire = simulateFirebaseReadback(stripUndefinedDeep(initial)) as Partial<RoomState>
    // Verify Firebase really stripped those keys on wire
    expect(wire.activeParticipantIds).toBeUndefined()
    expect(wire.duelPublicPuzzles).toBeUndefined()
    expect(wire.players?.['p-1']?.rows).toBeUndefined()

    // Normalize must restore every single field safely
    const hydrated = normalizeRoomState(wire)
    expect(hydrated.activeParticipantIds).toEqual([])
    expect(hydrated.duelPublicPuzzles).toEqual({})
    expect(hydrated.duelRevealedAnswers).toEqual({})
    expect(hydrated.publicPuzzle).toBeNull()
    expect(hydrated.revealedAnswer).toBeNull()
    expect(hydrated.players['p-1'].rows).toEqual([])
    expect(hydrated.players['p-1'].solvedAt).toBeNull()
    expect(hydrated.players['p-1'].solveRank).toBeNull()
  })
})
