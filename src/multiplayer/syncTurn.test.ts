import { describe, it, expect } from 'vitest'
import type { Puzzle } from '../engine/types'
import { generateTournamentBracket } from './tournament'
import {
  createEmptyHostVault,
  forceMatchWinnerTransition,
  handleCraftTransition,
  handleGuessTransition,
  handlePresenceTransition,
  rematchTournamentMatchTransition,
  startDuelCraftingTransition,
  startRoundTransition,
  startTournamentMatchTransition,
} from './turnEngine'
import type { PlayerProgress, RoomState } from './types'

const CLASSIC_9: Puzzle = {
  id: 'classic-9',
  mode: 'classic',
  subject: 'all',
  tokens: ['1', '2', '×', '3', '+', '4', '=', '4', '0'],
}

const PUZZLE_A: Puzzle = {
  id: 'puz-a',
  mode: 'classic',
  subject: 'all',
  tokens: ['1', '2', '×', '3', '+', '4', '=', '4', '0'],
}
const PUZZLE_B: Puzzle = {
  id: 'puz-b',
  mode: 'classic',
  subject: 'all',
  tokens: ['1', '5', '×', '2', '+', '5', '=', '3', '5'],
}
const WRONG_GUESS = ['9', '9', '−', '1', '1', '=', '8', '8', '0'].slice(0, 9)

function makePlayer(id: string, name: string, overrides: Partial<PlayerProgress> = {}): PlayerProgress {
  return {
    playerId: id,
    name,
    team: '',
    role: 'player',
    connected: true,
    totalScore: 0,
    roundScore: 0,
    rows: [],
    solvedAt: null,
    solveRank: null,
    ...overrides,
  }
}

function makeLobbyRoom(format: RoomState['format'], players: Record<string, PlayerProgress>, hostId = 'host'): RoomState {
  return {
    roomCode: 'ABCD',
    format,
    hostId,
    version: 1,
    protocolVersion: 2,
    phase: 'lobby',
    round: 0,
    roundId: 'lobby',
    turn: 0,
    turnTargetIds: [],
    turnSubmittedIds: [],
    settings: {
      mode: 'classic',
      subject: 'all',
      timeLimitSec: 180,
      totalRounds: 5,
    },
    publicPuzzle: null,
    revealedAnswer: null,
    roundStartedAt: null,
    endsAt: null,
    activeParticipantIds: [],
    broadcasterRevealTokens: false,
    players,
    bracket: null,
    duelPublicPuzzles: {},
    duelRevealedAnswers: {},
    updatedAt: 1000,
  }
}

describe('Simultaneous turn engine & edge cases', () => {
  it('waits for all turn targets before grading & advancing turn, preserving reqId', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '방장', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)
    expect(playing.turn).toBe(1)
    expect(playing.turnTargetIds).toEqual(['pA', 'pB'])

    // A submits wrong guess -> stored in pending, not graded yet
    const afterA = handleGuessTransition(playing, vault, {
      playerId: 'pA',
      roundId: playing.roundId,
      reqId: 'req-A1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    expect(afterA.turn).toBe(1)
    expect(afterA.turnSubmittedIds).toEqual(['pA'])
    expect(vault.hostFullRows['pA']).toBeUndefined()

    // B submits wrong guess -> both graded simultaneously, turn advances to 2
    const afterB = handleGuessTransition(afterA, vault, {
      playerId: 'pB',
      roundId: playing.roundId,
      reqId: 'req-B1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 12000,
    })
    expect(afterB.turn).toBe(2)
    expect(afterB.turnSubmittedIds).toEqual([])
    expect(vault.hostFullRows['pA']?.length).toBe(1)
    expect(vault.hostFullRows['pA']?.[0].reqId).toBe('req-A1')
    expect(vault.hostFullRows['pB']?.length).toBe(1)
    expect(vault.hostFullRows['pB']?.[0].reqId).toBe('req-B1')
  })

  it('rejects missing, non-integer, zero, stale-turn, and duplicate submissions', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('group', {
      host: makePlayer('host', '방장'),
      pB: makePlayer('pB', '참가자B'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)

    // Missing turn
    expect(
      handleGuessTransition(playing, vault, {
        playerId: 'host',
        roundId: playing.roundId,
        reqId: 'r1',
        tokens: WRONG_GUESS,
        submittedTurn: undefined,
        now: 11000,
      }),
    ).toBe(playing)

    // Zero / float / stale turn
    for (const badTurn of [0, -1, 1.5, 2]) {
      expect(
        handleGuessTransition(playing, vault, {
          playerId: 'host',
          roundId: playing.roundId,
          reqId: `r-bad-${badTurn}`,
          tokens: WRONG_GUESS,
          submittedTurn: badTurn,
          now: 11000,
        }),
      ).toBe(playing)
    }

    // Valid turn 1 submission
    const afterHost = handleGuessTransition(playing, vault, {
      playerId: 'host',
      roundId: playing.roundId,
      reqId: 'r-ok',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    expect(afterHost.turnSubmittedIds).toEqual(['host'])

    // Second submission in same turn by same player rejected
    expect(
      handleGuessTransition(afterHost, vault, {
        playerId: 'host',
        roundId: playing.roundId,
        reqId: 'r-dup2',
        tokens: PUZZLE_A.tokens,
        submittedTurn: 1,
        now: 11500,
      }),
    ).toBe(afterHost)
  })

  it('locks turnTargetIds so late joiners do not stall the current turn and join on next turn', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('group', {
      host: makePlayer('host', '방장'),
      pA: makePlayer('pA', '학생A'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)
    expect(playing.turnTargetIds).toEqual(['host', 'pA'])

    // Simulate late joiner pLate entering mid-turn 1 (added to activeParticipantIds, NOT turnTargetIds)
    const withLate: RoomState = {
      ...playing,
      players: { ...playing.players, pLate: makePlayer('pLate', '늦참') },
      activeParticipantIds: [...playing.activeParticipantIds, 'pLate'],
    }

    // Late joiner cannot submit in turn 1
    expect(
      handleGuessTransition(withLate, vault, {
        playerId: 'pLate',
        roundId: playing.roundId,
        reqId: 'r-late',
        tokens: WRONG_GUESS,
        submittedTurn: 1,
        now: 11000,
      }),
    ).toBe(withLate)

    // host + pA submit -> turn 1 closes without waiting for pLate, and turn 2 includes pLate!
    const s1 = handleGuessTransition(withLate, vault, {
      playerId: 'host',
      roundId: playing.roundId,
      reqId: 'r-h1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11100,
    })
    const s2 = handleGuessTransition(s1, vault, {
      playerId: 'pA',
      roundId: playing.roundId,
      reqId: 'r-a1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11200,
    })
    expect(s2.turn).toBe(2)
    expect(s2.turnTargetIds).toEqual(['host', 'pA', 'pLate'])
  })

  it('flushes pending guesses when remaining targets disconnect (including all-offline) and closes round when last unsolved disconnects', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '방장', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)

    // Case 1: A submits, then BOTH A and B disconnect -> A's pending guess still flushes!
    const afterA = handleGuessTransition(playing, vault, {
      playerId: 'pA',
      roundId: playing.roundId,
      reqId: 'req-A',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    const afterBothOff = handlePresenceTransition(afterA, vault, {
      pA: { online: false, ts: 12000 },
      pB: { online: false, ts: 12000 },
    })
    expect(afterBothOff.turn).toBe(2)
    expect(Object.keys(vault.pendingTurnGuesses)).toHaveLength(0)
    expect(vault.hostFullRows['pA']?.length).toBe(1)

    // Case 2: A solved on turn 1, B did not solve; on turn 2 with empty pending queue, B disconnects -> round ends cleanly
    const vault2 = createEmptyHostVault()
    const p2 = startRoundTransition(lobby, vault2, PUZZLE_A, 20000)
    const p2A = handleGuessTransition(p2, vault2, {
      playerId: 'pA',
      roundId: p2.roundId,
      reqId: 'req-solve',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 21000,
    })
    const p2B = handleGuessTransition(p2A, vault2, {
      playerId: 'pB',
      roundId: p2.roundId,
      reqId: 'req-wrong',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 22000,
    })
    expect(p2B.phase).toBe('playing')
    expect(p2B.turn).toBe(2)

    const afterBOff = handlePresenceTransition(p2B, vault2, {
      pB: { online: false, ts: 23000 },
    })
    expect(afterBOff.phase).toBe('round-result')
  })

  it('guards rejected tournament match start, clears pending on forceMatchWinner, and scopes tournament solveRank per match', () => {
    const vault = createEmptyHostVault()
    const bracket = generateTournamentBracket([
      { id: 'seed-1', name: '1반', team: '' },
      { id: 'seed-2', name: '2반', team: '' },
      { id: 'seed-3', name: '3반', team: '' },
      { id: 'seed-4', name: '4반', team: '' },
    ])
    const players: Record<string, PlayerProgress> = {
      host: makePlayer('host', '교사', { role: 'host' }),
      'seed-1': makePlayer('seed-1', '1반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
      'seed-2': makePlayer('seed-2', '2반', { isSeedSlot: true, assignedPlayerId: 'u2', connected: false }),
      'seed-3': makePlayer('seed-3', '3반', { isSeedSlot: true, assignedPlayerId: 'u3', connected: false }),
      'seed-4': makePlayer('seed-4', '4반', { isSeedSlot: true, assignedPlayerId: 'u4', connected: false }),
      u1: makePlayer('u1', '선수1'),
      u2: makePlayer('u2', '선수2'),
      u3: makePlayer('u3', '선수3'),
      u4: makePlayer('u4', '선수4'),
    }
    const lobby: RoomState = { ...makeLobbyRoom('tournament', players), bracket }
    const [m1, m2] = bracket.matches.filter((m) => m.status === 'ready')

    // Start Match 1
    const sM1 = startTournamentMatchTransition(lobby, vault, m1.id, PUZZLE_A, 10000)
    expect(sM1.bracket?.activeMatchId).toBe(m1.id)
    expect(vault.secretPuzzle?.id).toBe(PUZZLE_A.id)

    // u1 submits pending guess
    const sPending = handleGuessTransition(sM1, vault, {
      playerId: 'u1',
      roundId: sM1.roundId,
      reqId: 'm1-u1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    expect(Object.keys(vault.pendingTurnGuesses)).toEqual(['u1'])

    // Rejected start of Match 2 while Match 1 is active MUST NOT overwrite secretPuzzle or pending guesses!
    const rejected = startTournamentMatchTransition(sPending, vault, m2.id, PUZZLE_B, 12000)
    expect(rejected).toBe(sPending)
    expect(vault.secretPuzzle?.id).toBe(PUZZLE_A.id)
    expect(Object.keys(vault.pendingTurnGuesses)).toEqual(['u1'])

    // Manual forceMatchWinner clears pendingTurnGuesses cleanly
    const forced = forceMatchWinnerTransition(sPending, vault, m1.id, m1.playerAId!)
    expect(Object.keys(vault.pendingTurnGuesses)).toHaveLength(0)
    expect(forced.bracket?.activeMatchId).toBeNull()

    // Mark u1 as having solved earlier, then start Match 2 -> u3 solving must get solveRank = 1 (not 2!)
    const withPrevSolved: RoomState = {
      ...forced,
      players: { ...forced.players, u1: { ...forced.players.u1, solvedAt: 11500, solveRank: 1 } },
    }
    const sM2 = startTournamentMatchTransition(withPrevSolved, vault, m2.id, PUZZLE_B, 20000)
    const afterU3 = handleGuessTransition(sM2, vault, {
      playerId: 'u3',
      roundId: sM2.roundId,
      reqId: 'm2-u3',
      tokens: PUZZLE_B.tokens,
      submittedTurn: 1,
      now: 21000,
    })
    const afterU4 = handleGuessTransition(afterU3, vault, {
      playerId: 'u4',
      roundId: sM2.roundId,
      reqId: 'm2-u4',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 22000,
    })
    expect(afterU4.phase).toBe('round-result')
    expect(afterU4.players.u3.solveRank).toBe(1)
    expect(afterU4.bracket?.activeMatchId).toBeNull()

    // Rematch guard: cannot rematch an unstarted pending match
    const finalMatch = afterU4.bracket!.matches.find((m) => m.round === 1)!
    const afterRematchValid = rematchTournamentMatchTransition(afterU4, vault, m2.id, PUZZLE_A, 30000)
    expect(afterRematchValid.bracket?.activeMatchId).toBe(m2.id)
    const rejectedRematch = rematchTournamentMatchTransition(afterRematchValid, vault, finalMatch.id, PUZZLE_B, 31000)
    expect(rejectedRematch).toBe(afterRematchValid)
    expect(vault.secretPuzzle?.id).toBe(PUZZLE_A.id)
  })

  it('locks 1:1 duel crafting to 2 connected players and enforces unified deadline now >= endsAt', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('duel1v1', {
      host: makePlayer('host', '방장'),
      p2: makePlayer('p2', '상대1'),
      p3: makePlayer('p3', '제3자'),
    })
    const crafting = startDuelCraftingTransition(lobby, vault)
    expect(crafting.phase).toBe('crafting')
    expect(crafting.activeParticipantIds).toEqual(['host', 'p2'])

    // 3rd player's craft is rejected
    const afterP3 = handleCraftTransition(crafting, vault, {
      playerId: 'p3',
      tokens: CLASSIC_9.tokens,
      mode: 'classic',
      subject: 'all',
    })
    expect(afterP3).toBe(crafting)

    // Both locked players craft -> playing starts with exact 2 participants
    const c1 = handleCraftTransition(crafting, vault, {
      playerId: 'host',
      tokens: PUZZLE_A.tokens,
      mode: 'classic',
      subject: 'all',
      now: 50000,
    })
    const playing = handleCraftTransition(c1, vault, {
      playerId: 'p2',
      tokens: PUZZLE_B.tokens,
      mode: 'classic',
      subject: 'all',
      now: 51000,
    })
    expect(playing.phase).toBe('playing')
    expect(playing.activeParticipantIds).toEqual(['host', 'p2'])
    expect(playing.turnTargetIds).toEqual(['host', 'p2'])

    // At exact deadline now === endsAt, guess is rejected and round closes cleanly
    const atDeadline = handleGuessTransition(playing, vault, {
      playerId: 'host',
      roundId: playing.roundId,
      reqId: 'late-exact',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: playing.endsAt!,
    })
    expect(atDeadline.phase).toBe('round-result')
    expect(vault.hostFullRows['host']).toBeUndefined()
  })
})
