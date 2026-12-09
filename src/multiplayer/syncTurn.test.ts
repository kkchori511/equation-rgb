import { describe, it, expect } from 'vitest'
import type { Puzzle } from '../engine/types'
import { generateTournamentBracket } from './tournament'
import {
  closeTurnTransition,
  createEmptyHostVault,
  forceMatchWinnerTransition,
  handleCraftTransition,
  handleGuessTransition,
  handleLeaveTransition,
  handlePresenceTransition,
  rematchTournamentMatchTransition,
  startDuelCraftingTransition,
  startRoundTransition,
  startTournamentMatchTransition,
} from './turnEngine'
import type { PlayerProgress, RoomState } from './types'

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
    solvedTurn: null,
    solveRank: null,
    ...overrides,
  }
}

function makeLobbyRoom(
  format: RoomState['format'],
  players: Record<string, PlayerProgress>,
  opts: { hostId?: string; timeLimitSec?: number } = {},
): RoomState {
  return {
    roomCode: 'ABCD',
    format,
    hostId: opts.hostId ?? 'host',
    version: 1,
    protocolVersion: 3,
    phase: 'lobby',
    round: 0,
    roundId: 'lobby',
    turn: 0,
    turnTargetIds: [],
    turnSubmittedIds: [],
    consecutiveEmptyTurns: 0,
    roundOutcome: null,
    roundWinnerIds: [],
    settings: {
      mode: 'classic',
      subject: 'all',
      timeLimitSec: opts.timeLimitSec ?? 120,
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

describe('v1.3.0 simultaneous turn engine, immediate signals, per-turn timer & mode rules', () => {
  it('grades immediately so submitter sees own signals right away while staying strictly turn-locked until others submit', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '교사', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)
    expect(playing.turn).toBe(1)
    expect(playing.turnTargetIds).toEqual(['pA', 'pB'])
    expect(playing.endsAt).toBe(10000 + 120_000)

    // A submits wrong guess -> IMMEDIATELY graded privately via onPrivateResult into pendingTurnRows (NOT public hostFullRows!), turn stays 1 and A is locked!
    const privateDeliveries: Array<{ target: string; reqId: string; isSolved: boolean }> = []
    const afterA = handleGuessTransition(playing, vault, {
      playerId: 'pA',
      roundId: playing.roundId,
      reqId: 'req-A1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
      onPrivateResult: (target, res) => {
        privateDeliveries.push({ target, reqId: res.reqId, isSolved: res.isSolved })
      },
    })
    expect(afterA.turn).toBe(1)
    expect(afterA.turnSubmittedIds).toEqual(['pA'])
    expect(privateDeliveries).toEqual([{ target: 'pA', reqId: 'req-A1', isSolved: false }])
    expect(vault.pendingTurnRows['pA']?.reqId).toBe('req-A1')
    expect(vault.hostFullRows['pA'] ?? []).toHaveLength(0)

    // A attempting to submit again in Turn 1 is strictly rejected
    const dupA = handleGuessTransition(afterA, vault, {
      playerId: 'pA',
      roundId: playing.roundId,
      reqId: 'req-A1-dup',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11500,
    })
    expect(dupA).toBe(afterA)

    // Transient mobile offline flicker for B must NOT unlock A to race ahead!
    const afterFlicker = handlePresenceTransition(afterA, vault, {
      pB: { online: false, ts: 12000 },
    })
    expect(afterFlicker.turn).toBe(1)

    // B submits -> Turn 1 closes, both rows commit into hostFullRows, and Turn 2 opens with a fresh per-turn timer!
    const afterB = handleGuessTransition(afterFlicker, vault, {
      playerId: 'pB',
      roundId: playing.roundId,
      reqId: 'req-B1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 15000,
    })
    expect(afterB.turn).toBe(2)
    expect(afterB.turnSubmittedIds).toEqual([])
    expect(afterB.endsAt).toBe(15000 + 120_000)
    expect(vault.hostFullRows['pA']?.length).toBe(1)
    expect(vault.hostFullRows['pB']?.length).toBe(1)
    expect(Object.keys(vault.pendingTurnRows)).toHaveLength(0)
  })

  it('supports unlimited per-turn timer (0 -> endsAt=null) and timed turn rollover + AFK cap', () => {
    const vault = createEmptyHostVault()
    const unlimitedLobby = makeLobbyRoom(
      'group',
      { host: makePlayer('host', '방장'), p2: makePlayer('p2', '친구') },
      { timeLimitSec: 0 },
    )
    const unlimitedPlay = startRoundTransition(unlimitedLobby, vault, PUZZLE_A, 10000)
    expect(unlimitedPlay.endsAt).toBeNull()

    // 1-minute per-turn timer: timeout on Turn 1 advances cleanly to Turn 2 with new 60s timer
    const vault2 = createEmptyHostVault()
    const timedLobby = makeLobbyRoom(
      'group',
      { host: makePlayer('host', '방장'), p2: makePlayer('p2', '친구') },
      { timeLimitSec: 60 },
    )
    const t1 = startRoundTransition(timedLobby, vault2, PUZZLE_A, 10000)
    expect(t1.endsAt).toBe(70000)
    const t2 = closeTurnTransition(t1, vault2, { now: 70000, timedOut: true })
    expect(t2.phase).toBe('playing')
    expect(t2.turn).toBe(2)
    expect(t2.endsAt).toBe(130000)
    expect(t2.consecutiveEmptyTurns).toBe(1)

    // 2nd consecutive empty timed-out turn STILL advances cleanly to Turn 3 (never force-ends!)
    const t3 = closeTurnTransition(t2, vault2, { now: 130000, timedOut: true })
    expect(t3.phase).toBe('playing')
    expect(t3.turn).toBe(3)
    expect(t3.lastTurnClosedByTimeout).toBe(true)
    expect(t3.endsAt).toBe(190000)
  })

  it('1 vs N waits for Turn T to finish before closing, ranks same-turn solvers by speed, and ends when <= 1 unsolved remains', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '교사', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
      pC: makePlayer('pC', '학생C'),
    })
    const t1 = startRoundTransition(lobby, vault, PUZZLE_A, 10000)

    // Turn 1: A solves first -> private result delivered ONLY to A, public RoomState reveals ZERO solve/score mid-turn!
    const privateA1: boolean[] = []
    const sA = handleGuessTransition(t1, vault, {
      playerId: 'pA',
      roundId: t1.roundId,
      reqId: 'a1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
      onPrivateResult: (target, res) => {
        if (target === 'pA') privateA1.push(res.isSolved)
      },
    })
    expect(privateA1).toEqual([true])
    expect(sA.phase).toBe('playing')
    expect(sA.turn).toBe(1)
    expect(sA.players.pA.solvedAt).toBeNull()
    expect(sA.players.pA.solveRank).toBeNull()
    expect(sA.players.pA.roundScore).toBe(0)

    // B & C miss Turn 1 -> Turn 1 closes, A's 1st-place rank & 300pts commit, 2 unsolved remain -> Turn 2 opens for [pB, pC]
    const sB1 = handleGuessTransition(sA, vault, {
      playerId: 'pB',
      roundId: t1.roundId,
      reqId: 'b1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 12000,
    })
    const sC1 = handleGuessTransition(sB1, vault, {
      playerId: 'pC',
      roundId: t1.roundId,
      reqId: 'c1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 13000,
    })
    expect(sC1.phase).toBe('playing')
    expect(sC1.turn).toBe(2)
    expect(sC1.players.pA.solveRank).toBe(1)
    expect(sC1.players.pA.roundScore).toBe(300)
    expect(sC1.turnTargetIds).toEqual(['pB', 'pC'])

    // Turn 2: B solves -> STILL waits for C to finish Turn 2, ZERO mid-turn public leak!
    const sB2 = handleGuessTransition(sC1, vault, {
      playerId: 'pB',
      roundId: t1.roundId,
      reqId: 'b2',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 15000,
    })
    expect(sB2.phase).toBe('playing')
    expect(sB2.turn).toBe(2)
    expect(sB2.players.pB.solveRank).toBeNull()
    expect(sB2.players.pB.roundScore).toBe(0)

    // C submits wrong on Turn 2 -> Turn 2 closes, B commits 2nd place (200pts), only 1 unsolved (C) remains -> ROUND ENDS!
    const sC2 = handleGuessTransition(sB2, vault, {
      playerId: 'pC',
      roundId: t1.roundId,
      reqId: 'c2',
      tokens: WRONG_GUESS,
      submittedTurn: 2,
      now: 16000,
    })
    expect(sC2.phase).toBe('round-result')
    expect(sC2.players.pB.solveRank).toBe(2)
    expect(sC2.players.pB.roundScore).toBe(200)
    expect(sC2.players.pC.roundScore).toBe(0)
  })

  it('non-1vN modes (group, duel1v1, tournament) decide by fewest turns and trigger DRAW rematch on same-turn tie', () => {
    // Case A: Same-turn tie in group mode -> DRAW (no winner points!)
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('group', {
      host: makePlayer('host', '방장'),
      p2: makePlayer('p2', '친구'),
    })
    const t1 = startRoundTransition(lobby, vault, PUZZLE_A, 10000)

    // Host solves first in Turn 1 -> MUST wait for p2's Turn 1 submission with ZERO mid-turn solve leak!
    const afterHost = handleGuessTransition(t1, vault, {
      playerId: 'host',
      roundId: t1.roundId,
      reqId: 'h1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
    })
    expect(afterHost.phase).toBe('playing')
    expect(afterHost.players.host.solvedTurn).toBeNull()
    expect(afterHost.players.host.solvedAt).toBeNull()

    // p2 ALSO solves in Turn 1 (slower timestamp, same turn count!) -> DRAW!
    const afterP2 = handleGuessTransition(afterHost, vault, {
      playerId: 'p2',
      roundId: t1.roundId,
      reqId: 'p2-1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 25000,
    })
    expect(afterP2.phase).toBe('round-result')
    expect(afterP2.roundOutcome).toBe('draw')
    expect(afterP2.roundWinnerIds).toEqual(['host', 'p2'])
    expect(afterP2.players.host.roundScore).toBe(0)
    expect(afterP2.players.p2.roundScore).toBe(0)

    // Case B: Tournament same-turn tie keeps activeMatchId open for rematch; solo-turn solver wins bracket!
    const tVault = createEmptyHostVault()
    const bracket = generateTournamentBracket([
      { id: 'seed-1', name: '1반', team: '' },
      { id: 'seed-2', name: '2반', team: '' },
    ])
    const tPlayers: Record<string, PlayerProgress> = {
      host: makePlayer('host', '교사', { role: 'host' }),
      'seed-1': makePlayer('seed-1', '1반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
      'seed-2': makePlayer('seed-2', '2반', { isSeedSlot: true, assignedPlayerId: 'u2', connected: false }),
      u1: makePlayer('u1', '선수1'),
      u2: makePlayer('u2', '선수2'),
    }
    const tLobby: RoomState = { ...makeLobbyRoom('tournament', tPlayers), bracket }
    const match = bracket.matches[0]
    const mStart = startTournamentMatchTransition(tLobby, tVault, match.id, PUZZLE_A, 10000)
    const mU1 = handleGuessTransition(mStart, tVault, {
      playerId: 'u1',
      roundId: mStart.roundId,
      reqId: 'tm1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
    })
    const mDraw = handleGuessTransition(mU1, tVault, {
      playerId: 'u2',
      roundId: mStart.roundId,
      reqId: 'tm2',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 12000,
    })
    expect(mDraw.phase).toBe('round-result')
    expect(mDraw.roundOutcome).toBe('draw')
    expect(mDraw.bracket?.activeMatchId).toBe(match.id) // stays open for rematch!

    // Rematch -> u1 solves Turn 1, u2 misses Turn 1 -> u1 wins and tournament finishes!
    const mRe = rematchTournamentMatchTransition(mDraw, tVault, match.id, PUZZLE_B, 20000)
    const rU1 = handleGuessTransition(mRe, tVault, {
      playerId: 'u1',
      roundId: mRe.roundId,
      reqId: 're1',
      tokens: PUZZLE_B.tokens,
      submittedTurn: 1,
      now: 21000,
    })
    const rU2 = handleGuessTransition(rU1, tVault, {
      playerId: 'u2',
      roundId: mRe.roundId,
      reqId: 're2',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 22000,
    })
    expect(rU2.phase).toBe('finished')
    expect(rU2.roundOutcome).toBe('win')
    expect(rU2.bracket?.championId).toBe('seed-1')
  })

  it('fixes 1:1 duel crafting stuck bug when mobile presence flickers offline between two crafts', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('duel1v1', {
      host: makePlayer('host', '김드위치'),
      p2: makePlayer('p2', '고땡라'),
      p3: makePlayer('p3', '관전자'),
    })
    const crafting = startDuelCraftingTransition(lobby, vault)
    expect(crafting.activeParticipantIds).toEqual(['host', 'p2'])

    // 3rd player rejected
    expect(
      handleCraftTransition(crafting, vault, {
        playerId: 'p3',
        tokens: PUZZLE_A.tokens,
        mode: 'classic',
        subject: 'all',
      }),
    ).toBe(crafting)

    // Player 1 crafts
    const c1 = handleCraftTransition(crafting, vault, {
      playerId: 'host',
      tokens: PUZZLE_A.tokens,
      mode: 'classic',
      subject: 'all',
      now: 30000,
    })
    expect(c1.phase).toBe('crafting')

    // Mobile Safari briefly disconnects Player 1 before Player 2 submits craft!
    const c1Flicker = handlePresenceTransition(c1, vault, {
      host: { online: false, ts: 31000 },
    })

    // Player 2 crafts -> MUST transition to playing immediately (no permanent stuck screen!)
    const playing = handleCraftTransition(c1Flicker, vault, {
      playerId: 'p2',
      tokens: PUZZLE_B.tokens,
      mode: 'classic',
      subject: 'all',
      now: 32000,
    })
    expect(playing.phase).toBe('playing')
    expect(playing.turn).toBe(1)
    expect(playing.turnTargetIds).toEqual(['host', 'p2'])
  })

  it('handles explicit leave_room cleanly and preserves tournament vault guards on rejected starts', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('group', {
      host: makePlayer('host', '방장'),
      p2: makePlayer('p2', '친구'),
    })
    const playing = startRoundTransition(lobby, vault, PUZZLE_A, 10000)
    const afterHost = handleGuessTransition(playing, vault, {
      playerId: 'host',
      roundId: playing.roundId,
      reqId: 'h1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    // p2 explicitly clicks Leave Room -> Turn 1 closes cleanly and advances to Turn 2
    const afterLeave = handleLeaveTransition(afterHost, vault, 'p2', 12000)
    expect(afterLeave.players.p2.left).toBe(true)
    expect(afterLeave.turn).toBe(2)

    // Tournament rejected start guard & forceMatchWinner
    const tVault = createEmptyHostVault()
    const bracket = generateTournamentBracket([
      { id: 'seed-1', name: '1반' },
      { id: 'seed-2', name: '2반' },
      { id: 'seed-3', name: '3반' },
      { id: 'seed-4', name: '4반' },
    ])
    const tLobby: RoomState = {
      ...makeLobbyRoom('tournament', {
        host: makePlayer('host', '교사', { role: 'host' }),
        'seed-1': makePlayer('seed-1', '1반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
        'seed-2': makePlayer('seed-2', '2반', { isSeedSlot: true, assignedPlayerId: 'u2', connected: false }),
        'seed-3': makePlayer('seed-3', '3반', { isSeedSlot: true, assignedPlayerId: 'u3', connected: false }),
        'seed-4': makePlayer('seed-4', '4반', { isSeedSlot: true, assignedPlayerId: 'u4', connected: false }),
        u1: makePlayer('u1', '선수1'),
        u2: makePlayer('u2', '선수2'),
        u3: makePlayer('u3', '선수3'),
        u4: makePlayer('u4', '선수4'),
      }),
      bracket,
    }
    const [m1, m2] = bracket.matches.filter((m) => m.status === 'ready')
    const s1 = startTournamentMatchTransition(tLobby, tVault, m1.id, PUZZLE_A, 10000)
    expect(startTournamentMatchTransition(s1, tVault, m2.id, PUZZLE_B, 11000)).toBe(s1)
    expect(tVault.secretPuzzle?.id).toBe(PUZZLE_A.id)

    const forced = forceMatchWinnerTransition(s1, tVault, m1.id, m1.playerAId!)
    expect(forced.bracket?.activeMatchId).toBeNull()
    expect(forced.roundOutcome).toBe('win')
  })

  it('prevents 1 vs N late joiners from inverting or duplicating rank scores and preserves rank-1 winner if they leave', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '교사', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
      pC: makePlayer('pC', '학생C'),
    })
    const t1 = startRoundTransition(lobby, vault, PUZZLE_A, 10000)
    // Unlocked (0) until first solve commits so pre-solve joiners get distinct sequential scores (P1-4)
    expect(t1.roundParticipantCount).toBe(0)

    // Turn 1: A solves, B & C miss -> Turn 1 closes, locks roundParticipantCount to 3, A gets 300pts
    const afterA = handleGuessTransition(t1, vault, {
      playerId: 'pA',
      roundId: t1.roundId,
      reqId: 'a1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
    })
    const afterB1 = handleGuessTransition(afterA, vault, {
      playerId: 'pB',
      roundId: t1.roundId,
      reqId: 'b1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11500,
    })
    const turn2 = handleGuessTransition(afterB1, vault, {
      playerId: 'pC',
      roundId: t1.roundId,
      reqId: 'c1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 12000,
    })
    expect(turn2.turn).toBe(2)
    expect(turn2.roundParticipantCount).toBe(3)
    expect(turn2.players.pA.roundScore).toBe(300)

    // Even if activeParticipantIds somehow expanded mid-round, roundParticipantCount stays locked at 3!
    const withLate: RoomState = {
      ...turn2,
      players: {
        ...turn2.players,
        pD: makePlayer('pD', '늦참D'),
        pE: makePlayer('pE', '늦참E'),
      },
      activeParticipantIds: [...turn2.activeParticipantIds, 'pD', 'pE'],
      turnTargetIds: ['pB', 'pC', 'pD', 'pE'],
    }
    // Turn 2: B solves, C/D/E miss (or leave)
    const afterB2 = handleGuessTransition(withLate, vault, {
      playerId: 'pB',
      roundId: t1.roundId,
      reqId: 'b2',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 13000,
    })
    // A leaves after already solving; C and D leave; E submits wrong -> Turn 2 closes cleanly
    const aLeft = handleLeaveTransition(afterB2, vault, 'pA', 13100)
    const cLeft = handleLeaveTransition(aLeft, vault, 'pC', 13200)
    const dLeft = handleLeaveTransition(cLeft, vault, 'pD', 13300)
    // E has NOT submitted Turn 2 yet -> round MUST stay playing until E submits Turn 2 (P1-1)!
    expect(dLeft.phase).toBe('playing')
    const afterE2 = handleGuessTransition(dLeft, vault, {
      playerId: 'pE',
      roundId: t1.roundId,
      reqId: 'e2',
      tokens: WRONG_GUESS,
      submittedTurn: 2,
      now: 13500,
    })
    expect(afterE2.phase).toBe('round-result')
    // 2nd place MUST score strictly less than 1st place (200 < 300, never 400!)
    expect(afterE2.players.pB.roundScore).toBe(200)
    expect(afterE2.players.pB.roundScore).toBeLessThan(afterE2.players.pA.roundScore)
    // Rank-1 winner is still preserved as ['pA'] even though A left!
    expect(afterE2.roundOutcome).toBe('win')
    expect(afterE2.roundWinnerIds).toEqual(['pA'])
  })

  it('v1.4.0 Codex guards: zero mid-turn leak (P0-1), 1vN leave keeps Turn T open for C (P1-1), tournament all-leave resets cleanly (P1-3), pre-solve joiners get distinct ranks (P1-4), timeout banner persists across Turn T (P2-1)', () => {
    // P0-1: Public RoomState after A submits CORRECT answer vs WRONG answer is byte-for-byte identical mid-turn!
    const vaultCorrect = createEmptyHostVault()
    const vaultWrong = createEmptyHostVault()
    const lobby = makeLobbyRoom('duel1v1', {
      pA: makePlayer('pA', '선수A'),
      pB: makePlayer('pB', '선수B'),
    })
    const start1 = startRoundTransition(lobby, vaultCorrect, PUZZLE_A, 10000)
    const start2 = startRoundTransition(lobby, vaultWrong, PUZZLE_A, 10000)
    const afterCorrect = handleGuessTransition(start1, vaultCorrect, {
      playerId: 'pA',
      roundId: start1.roundId,
      reqId: 'req-1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
    })
    const afterWrong = handleGuessTransition(start2, vaultWrong, {
      playerId: 'pA',
      roundId: start2.roundId,
      reqId: 'req-1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 11000,
    })
    expect(afterCorrect).toEqual(afterWrong)

    // P1-1: 1 vs N with A, B, C -> A solves Turn 1, B leaves mid-Turn 1 -> Turn 1 MUST stay open for C!
    const v1 = createEmptyHostVault()
    const cLobby = makeLobbyRoom('classroom', {
      host: makePlayer('host', '교사', { role: 'host' }),
      pA: makePlayer('pA', '학생A'),
      pB: makePlayer('pB', '학생B'),
      pC: makePlayer('pC', '학생C'),
    })
    const ct1 = startRoundTransition(cLobby, v1, PUZZLE_A, 10000)
    const cAfterA = handleGuessTransition(ct1, v1, {
      playerId: 'pA',
      roundId: ct1.roundId,
      reqId: 'a1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 1,
      now: 11000,
    })
    const cAfterBLeave = handleLeaveTransition(cAfterA, v1, 'pB', 11500)
    expect(cAfterBLeave.phase).toBe('playing')
    expect(cAfterBLeave.turn).toBe(1)
    expect(cAfterBLeave.turnTargetIds).toEqual(['pA', 'pC'])
    // Once C submits Turn 1, Turn 1 closes and round ends (only C unsolved)
    const cAfterC = handleGuessTransition(cAfterBLeave, v1, {
      playerId: 'pC',
      roundId: ct1.roundId,
      reqId: 'c1',
      tokens: WRONG_GUESS,
      submittedTurn: 1,
      now: 12000,
    })
    expect(cAfterC.phase).toBe('round-result')
    expect(cAfterC.players.pA.solveRank).toBe(1)

    // P1-3: Tournament both contestants explicitly leave -> cancels active match cleanly back to lobby!
    const tv = createEmptyHostVault()
    const bracket = generateTournamentBracket([
      { id: 'seed-1', name: '1반' },
      { id: 'seed-2', name: '2반' },
    ])
    const tLobby: RoomState = {
      ...makeLobbyRoom('tournament', {
        host: makePlayer('host', '교사', { role: 'host' }),
        'seed-1': makePlayer('seed-1', '1반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
        'seed-2': makePlayer('seed-2', '2반', { isSeedSlot: true, assignedPlayerId: 'u2', connected: false }),
        u1: makePlayer('u1', '선수1'),
        u2: makePlayer('u2', '선수2'),
      }),
      bracket,
    }
    const matchId = bracket.matches[0].id
    const tPlay = startTournamentMatchTransition(tLobby, tv, matchId, PUZZLE_A, 10000)
    const tAfterU1Leave = handleLeaveTransition(tPlay, tv, 'u1', 11000)
    const tAfterU2Leave = handleLeaveTransition(tAfterU1Leave, tv, 'u2', 11500)
    expect(tAfterU2Leave.phase).toBe('lobby')
    expect(tAfterU2Leave.bracket?.activeMatchId).toBeNull()
    expect(tAfterU2Leave.bracket?.matches[0].status).toBe('ready')

    // P1-4: 1 vs N starts with 2 players, 2 join before first solve -> all 4 solve Turn 2 -> distinct scores 400/300/200/100!
    const v4 = createEmptyHostVault()
    const lobby2 = makeLobbyRoom('classroom', {
      host: makePlayer('host', '교사', { role: 'host' }),
      p1: makePlayer('p1', '학생1'),
      p2: makePlayer('p2', '학생2'),
    })
    const r1 = startRoundTransition(lobby2, v4, PUZZLE_A, 10000)
    const r1TimedOut = closeTurnTransition(r1, v4, { now: 130000, timedOut: true })
    expect(r1TimedOut.lastTurnClosedByTimeout).toBe(true)
    const r2With4: RoomState = {
      ...r1TimedOut,
      players: {
        ...r1TimedOut.players,
        p3: makePlayer('p3', '학생3'),
        p4: makePlayer('p4', '학생4'),
      },
      activeParticipantIds: ['p1', 'p2', 'p3', 'p4'],
      turnTargetIds: ['p1', 'p2', 'p3', 'p4'],
    }
    const g1 = handleGuessTransition(r2With4, v4, {
      playerId: 'p1',
      roundId: r2With4.roundId,
      reqId: 'g1',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 131000,
    })
    // P2-1: lastTurnClosedByTimeout stays true during Turn 2 until Turn 2 closes!
    expect(g1.lastTurnClosedByTimeout).toBe(true)
    const g2 = handleGuessTransition(g1, v4, {
      playerId: 'p2',
      roundId: r2With4.roundId,
      reqId: 'g2',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 132000,
    })
    const g3 = handleGuessTransition(g2, v4, {
      playerId: 'p3',
      roundId: r2With4.roundId,
      reqId: 'g3',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 133000,
    })
    const g4 = handleGuessTransition(g3, v4, {
      playerId: 'p4',
      roundId: r2With4.roundId,
      reqId: 'g4',
      tokens: PUZZLE_A.tokens,
      submittedTurn: 2,
      now: 134000,
    })
    expect(g4.phase).toBe('round-result')
    expect(g4.players.p1.roundScore).toBe(400)
    expect(g4.players.p2.roundScore).toBe(300)
    expect(g4.players.p3.roundScore).toBe(200)
    expect(g4.players.p4.roundScore).toBe(100)
  })

  it('guards 1:1 crafting against duplicate overwrite, stale session IDs, explicit leave, and tournament self-match', () => {
    const vault = createEmptyHostVault()
    const lobby = makeLobbyRoom('duel1v1', {
      host: makePlayer('host', '김드위치'),
      p2: makePlayer('p2', '고땡라'),
    })
    const crafting = startDuelCraftingTransition(lobby, vault, 10000)

    // Stale craftSessionId rejected
    expect(
      handleCraftTransition(crafting, vault, {
        playerId: 'p2',
        craftSessionId: 'craft-old-999',
        tokens: PUZZLE_A.tokens,
        mode: 'classic',
        subject: 'all',
      }),
    ).toBe(crafting)

    // First valid craft accepted; second craft from same player MUST NOT overwrite it!
    const c1 = handleCraftTransition(crafting, vault, {
      playerId: 'p2',
      craftSessionId: crafting.roundId,
      tokens: PUZZLE_A.tokens,
      mode: 'classic',
      subject: 'all',
    })
    expect(vault.secretDuelCrafts['p2']?.tokens).toEqual(PUZZLE_A.tokens)
    const dupCraft = handleCraftTransition(c1, vault, {
      playerId: 'p2',
      craftSessionId: crafting.roundId,
      tokens: PUZZLE_B.tokens,
      mode: 'classic',
      subject: 'all',
    })
    expect(dupCraft).toBe(c1)
    expect(vault.secretDuelCrafts['p2']?.tokens).toEqual(PUZZLE_A.tokens)

    // Explicit leave by p2 during crafting aborts back to lobby cleanly so host never plays solo!
    const afterLeave = handleLeaveTransition(c1, vault, 'p2', 11000)
    expect(afterLeave.phase).toBe('lobby')
    expect(Object.keys(vault.secretDuelCrafts)).toHaveLength(0)

    // Tournament self-match guard: same real player u1 assigned to both slots is rejected!
    const tVault = createEmptyHostVault()
    const bracket = generateTournamentBracket([
      { id: 'seed-1', name: '1반' },
      { id: 'seed-2', name: '2반' },
    ])
    const selfMatchRoom: RoomState = {
      ...makeLobbyRoom('tournament', {
        host: makePlayer('host', '교사', { role: 'host' }),
        'seed-1': makePlayer('seed-1', '1반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
        'seed-2': makePlayer('seed-2', '2반', { isSeedSlot: true, assignedPlayerId: 'u1', connected: false }),
        u1: makePlayer('u1', '선수1'),
      }),
      bracket,
    }
    expect(
      startTournamentMatchTransition(selfMatchRoom, tVault, bracket.matches[0].id, PUZZLE_A, 20000),
    ).toBe(selfMatchRoom)
    expect(tVault.secretPuzzle).toBeNull()
  })
})
