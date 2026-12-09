import { CLASSIC_ALL_TOKENS, validateClassicEquation } from '../engine/classic'
import { getHighSchoolKeyGroups, validateHighSchoolSyntax } from '../engine/highschool'
import { evaluateSignals, isAllGreen } from '../engine/signal'
import type { GameMode, Puzzle, SignalColor, SubjectId } from '../engine/types'
import type { PrivateTurnResult } from '../net/transport'
import { calculateSequentialRankScore, completeTournamentMatch } from './tournament'
import type {
  PlayerProgress,
  PublicPuzzle,
  RevealedAnswer,
  RoomState,
  RoundOutcome,
} from './types'

export interface HostFullRow {
  reqId?: string
  turn?: number
  tokens: string[]
  signals: SignalColor[]
  submittedAt: number
}

export interface HostSecretVault {
  secretPuzzle: Puzzle | null
  secretDuelPuzzles: Record<string, Puzzle>
  secretDuelCrafts: Record<string, { tokens: string[]; mode: GameMode; subject: SubjectId }>
  /** Committed scored rows from COMPLETED turns (safe to publish signals/status publicly) */
  hostFullRows: Record<string, HostFullRow[]>
  /**
   * Uncommitted scored rows from the CURRENT in-progress turn.
   * NEVER exposed in public RoomState until the turn closes (P0 anti-leak guarantee);
   * the submitting player immediately receives their own signals via PrivateTurnResult!
   */
  pendingTurnRows: Record<string, HostFullRow>
  processedReqIds: Set<string>
}

export function createEmptyHostVault(): HostSecretVault {
  return {
    secretPuzzle: null,
    secretDuelPuzzles: {},
    secretDuelCrafts: {},
    hostFullRows: {},
    pendingTurnRows: {},
    processedReqIds: new Set<string>(),
  }
}

export function computeTurnEndsAt(timeLimitSec: number, now: number): number | null {
  return timeLimitSec > 0 ? now + timeLimitSec * 1000 : null
}

export function toPublicPuzzle(puzzle: Puzzle): PublicPuzzle {
  return {
    id: puzzle.id,
    mode: puzzle.mode,
    subject: puzzle.subject,
    unit: puzzle.unit,
    title: puzzle.title,
    tokenLength: puzzle.tokens.length,
    given: puzzle.given,
    hint: puzzle.hint,
  }
}

export function getAllowedTokensFor(mode: GameMode, subject: SubjectId): Set<string> {
  if (mode === 'classic') return new Set<string>(CLASSIC_ALL_TOKENS)
  return new Set<string>(getHighSchoolKeyGroups(subject).flatMap((g) => g.tokens))
}

/** Resolve actual playing participant ID for a tournament slot (assigned real player or seed slot) */
export function resolveSlotPlayerId(
  players: Record<string, PlayerProgress>,
  slotId: string | null,
): string | null {
  if (!slotId) return null
  const slot = players[slotId]
  if (!slot) return slotId
  return slot.assignedPlayerId || slotId
}

/** Active non-seed players who have NOT explicitly left the room */
export function getActivePlayers(
  state: RoomState,
  opts: { unsolvedOnly?: boolean; connectedOnly?: boolean } = {},
): PlayerProgress[] {
  const { unsolvedOnly = false, connectedOnly = false } = opts
  const ids =
    state.activeParticipantIds.length > 0
      ? state.activeParticipantIds
      : Object.values(state.players)
          .filter((p) => p.role === 'player' && !p.isSeedSlot)
          .map((p) => p.playerId)
  return ids
    .map((id) => state.players[id])
    .filter(
      (p): p is PlayerProgress =>
        Boolean(
          p &&
            p.role === 'player' &&
            !p.isSeedSlot &&
            !p.left &&
            (!connectedOnly || p.connected) &&
            (!unsolvedOnly || p.solvedAt === null),
        ),
    )
}

/** Compute the locked participant snapshot for a newly opened turn */
export function computeTurnTargetIds(state: RoomState): string[] {
  if (state.format === 'duel1v1' || state.format === 'tournament') {
    return getActivePlayers(state, { unsolvedOnly: true, connectedOnly: false }).map(
      (p) => p.playerId,
    )
  }
  const connectedUnsolved = getActivePlayers(state, { unsolvedOnly: true, connectedOnly: true })
  if (connectedUnsolved.length > 0) {
    return connectedUnsolved.map((p) => p.playerId)
  }
  return getActivePlayers(state, { unsolvedOnly: true, connectedOnly: false }).map(
    (p) => p.playerId,
  )
}

/**
 * Participants currently expected to submit to close the active turn.
 * Transient mobile disconnects do NOT remove a player mid-turn;
 * only explicit `leave_room`, per-turn timer expiry, or host force-close advances past an unsubmitted player.
 */
export function getWaitingTurnTargets(state: RoomState): PlayerProgress[] {
  const targetIds =
    state.turnTargetIds.length > 0
      ? state.turnTargetIds
      : state.activeParticipantIds.length > 0
        ? state.activeParticipantIds
        : Object.values(state.players)
            .filter((p) => p.role === 'player' && !p.isSeedSlot)
            .map((p) => p.playerId)

  return targetIds
    .map((id) => state.players[id])
    .filter(
      (p): p is PlayerProgress =>
        Boolean(p && p.role === 'player' && !p.isSeedSlot && !p.left && p.solvedAt === null),
    )
}

/** Find the rank-1 solver strictly within the current round/match's activeParticipantIds (even if they left after solving) */
export function findScopedFirstSolver(state: RoomState): PlayerProgress | undefined {
  const ids =
    state.activeParticipantIds.length > 0
      ? state.activeParticipantIds
      : Object.values(state.players)
          .filter((p) => p.role === 'player' && !p.isSeedSlot)
          .map((p) => p.playerId)
  return ids
    .map((id) => state.players[id])
    .find((p) => Boolean(p && p.solveRank === 1))
}

export function buildRoundEndState(
  prev: RoomState,
  secretPuzzle: Puzzle | null,
  secretDuelPuzzles: Record<string, Puzzle>,
  opts: {
    explicitPhase?: 'round-result' | 'finished'
    outcome?: RoundOutcome | null
    winnerIds?: string[]
  } = {},
): RoomState {
  const revealedAnswer: RevealedAnswer | null = secretPuzzle
    ? { tokens: secretPuzzle.tokens, explanation: secretPuzzle.explanation }
    : prev.revealedAnswer

  const duelRevealedAnswers: Record<string, RevealedAnswer> = {}
  for (const [pid, puz] of Object.entries(secretDuelPuzzles)) {
    duelRevealedAnswers[pid] = { tokens: puz.tokens, explanation: puz.explanation }
  }

  const nextPhase =
    opts.explicitPhase ??
    (prev.format === 'classroom' && prev.round >= prev.settings.totalRounds
      ? 'finished'
      : 'round-result')

  return {
    ...prev,
    phase: nextPhase,
    turnTargetIds: [],
    turnSubmittedIds: [],
    endsAt: null,
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: opts.outcome ?? prev.roundOutcome ?? null,
    roundWinnerIds: opts.winnerIds ?? prev.roundWinnerIds ?? [],
    revealedAnswer,
    duelRevealedAnswers,
  }
}

/**
 * Close the current turn (all targets submitted, per-turn timer expired, or host forced turn close):
 * 1) Commit all pendingTurnRows (sorted by submittedAt ascending) into hostFullRows & player solve/score state.
 * 2) Evaluate mode-specific win/draw/early-end rules.
 * 3) If round continues, open Turn T+1 with a fresh per-turn timer.
 */
export function closeTurnTransition(
  prev: RoomState,
  vault: HostSecretVault,
  opts: { now?: number; timedOut?: boolean } = {},
): RoomState {
  if (prev.phase !== 'playing') return prev
  const now = opts.now ?? Date.now()
  const timedOut = Boolean(opts.timedOut)

  const pendingEntries = Object.entries(vault.pendingTurnRows).sort(
    (a, b) => a[1].submittedAt - b[1].submittedAt,
  )
  const hadSubmissions = prev.turnSubmittedIds.length > 0 || pendingEntries.length > 0
  const nextEmptyTurns = timedOut && !hadSubmissions ? (prev.consecutiveEmptyTurns ?? 0) + 1 : 0

  let nextPlayers: Record<string, PlayerProgress> = { ...prev.players }
  let nextRoundParticipantCount = prev.roundParticipantCount ?? 0

  const activeIds =
    prev.activeParticipantIds.length > 0
      ? prev.activeParticipantIds
      : Object.values(nextPlayers)
          .filter((p) => p.role === 'player' && !p.isSeedSlot)
          .map((p) => p.playerId)

  let alreadySolvedCount = activeIds.filter(
    (id) => nextPlayers[id]?.solvedAt !== null && nextPlayers[id]?.solvedAt !== undefined,
  ).length

  // Commit every pending guess for Turn T into hostFullRows & public player progress!
  const solvedThisTurnIds: string[] = []
  for (const [pid, row] of pendingEntries) {
    const player = nextPlayers[pid]
    if (!player || player.role !== 'player' || player.solvedAt !== null) continue

    const prevFull = vault.hostFullRows[pid] ?? []
    vault.hostFullRows[pid] = [...prevFull, row]

    const solved = row.signals.length > 0 && isAllGreen(row.signals)
    if (solved) {
      solvedThisTurnIds.push(pid)
      if (prev.format === 'classroom') {
        // Lock participant count on first solve to actual active count (prevents P1-4 score duplication & P1-1 score inversion!)
        const lockedTotal =
          nextRoundParticipantCount > 0
            ? nextRoundParticipantCount
            : Math.max(1, activeIds.length)
        nextRoundParticipantCount = lockedTotal
        const solveRank = ++alreadySolvedCount
        const earned = calculateSequentialRankScore(solveRank, lockedTotal)
        nextPlayers = {
          ...nextPlayers,
          [pid]: {
            ...player,
            solvedAt: row.submittedAt,
            solvedTurn: prev.turn,
            solveRank,
            roundScore: earned,
            totalScore: player.totalScore + earned,
          },
        }
      } else {
        nextPlayers = {
          ...nextPlayers,
          [pid]: {
            ...player,
            solvedAt: row.submittedAt,
            solvedTurn: prev.turn,
          },
        }
      }
    }
  }
  vault.pendingTurnRows = {}

  const committedState: RoomState = {
    ...prev,
    players: nextPlayers,
    roundParticipantCount: nextRoundParticipantCount,
  }

  // 1) Non-classroom modes (group, duel1v1, tournament): fewest turns wins; same-turn tie = DRAW -> rematch!
  if (committedState.format !== 'classroom') {
    const solvedThisTurn = solvedThisTurnIds
      .map((id) => committedState.players[id])
      .filter((p): p is PlayerProgress => Boolean(p))

    if (solvedThisTurn.length === 1) {
      const winner = solvedThisTurn[0]
      const earned = 100
      const scoredPlayers: Record<string, PlayerProgress> = {
        ...committedState.players,
        [winner.playerId]: {
          ...winner,
          solveRank: 1,
          roundScore: earned,
          totalScore: winner.totalScore + earned,
        },
      }
      const scoredState: RoomState = { ...committedState, players: scoredPlayers }

      if (committedState.format === 'tournament' && committedState.bracket?.activeMatchId) {
        const activeMatch = committedState.bracket.matches.find(
          (m) => m.id === committedState.bracket?.activeMatchId,
        )
        if (activeMatch) {
          const slotAPlayer = resolveSlotPlayerId(scoredPlayers, activeMatch.playerAId)
          const slotBPlayer = resolveSlotPlayerId(scoredPlayers, activeMatch.playerBId)
          const winSlot =
            winner.playerId === slotAPlayer
              ? activeMatch.playerAId
              : winner.playerId === slotBPlayer
                ? activeMatch.playerBId
                : null
          if (winSlot) {
            const nextBracket = completeTournamentMatch(committedState.bracket, activeMatch.id, winSlot)
            return buildRoundEndState(
              { ...scoredState, bracket: nextBracket },
              vault.secretPuzzle,
              vault.secretDuelPuzzles,
              {
                explicitPhase: nextBracket.championId ? 'finished' : 'round-result',
                outcome: 'win',
                winnerIds: [winner.playerId],
              },
            )
          }
        }
      }

      return buildRoundEndState(scoredState, vault.secretPuzzle, vault.secretDuelPuzzles, {
        outcome: 'win',
        winnerIds: [winner.playerId],
      })
    }

    if (solvedThisTurn.length >= 2) {
      return buildRoundEndState(committedState, vault.secretPuzzle, vault.secretDuelPuzzles, {
        explicitPhase: 'round-result',
        outcome: 'draw',
        winnerIds: solvedThisTurn.map((p) => p.playerId),
      })
    }

    // If all active players explicitly left, abort instead of spinning empty turns forever (P1-3)
    const remainingActive = getActivePlayers(committedState)
    if (remainingActive.length === 0) {
      if (committedState.format === 'tournament' && committedState.bracket?.activeMatchId) {
        const activeMatchId = committedState.bracket.activeMatchId
        return {
          ...committedState,
          phase: 'lobby',
          turn: 0,
          turnTargetIds: [],
          turnSubmittedIds: [],
          endsAt: null,
          lastTurnClosedByTimeout: false,
          activeParticipantIds: [],
          bracket: {
            ...committedState.bracket,
            activeMatchId: null,
            matches: committedState.bracket.matches.map((m) =>
              m.id === activeMatchId ? { ...m, status: 'ready', winnerId: null } : m,
            ),
          },
        }
      }
      return buildRoundEndState(committedState, vault.secretPuzzle, vault.secretDuelPuzzles, {
        explicitPhase: 'round-result',
        outcome: 'manual-end',
        winnerIds: [],
      })
    }

    // Nobody solved this turn: always advance to Turn T+1 with a fresh per-turn timer
    const nextBase: RoomState = {
      ...committedState,
      turn: committedState.turn + 1,
      turnSubmittedIds: [],
      consecutiveEmptyTurns: nextEmptyTurns,
      lastTurnClosedByTimeout: timedOut,
      endsAt: computeTurnEndsAt(committedState.settings.timeLimitSec, now),
    }
    return {
      ...nextBase,
      turnTargetIds: computeTurnTargetIds(nextBase),
    }
  }

  // 2) Classroom (1 vs N) mode: after Turn T closes, end immediately if <= 1 unsolved remains (or 0 active players left)
  const activeNonLeft = getActivePlayers(committedState)
  const remainingUnsolved = activeNonLeft.filter((p) => p.solvedAt === null)
  const shouldEndClassroom =
    activeNonLeft.length === 0 ||
    (activeNonLeft.length >= 2 && remainingUnsolved.length <= 1) ||
    (activeNonLeft.length === 1 && remainingUnsolved.length === 0)

  if (shouldEndClassroom) {
    const first = findScopedFirstSolver(committedState)
    return buildRoundEndState(committedState, vault.secretPuzzle, vault.secretDuelPuzzles, {
      outcome: first ? 'win' : 'manual-end',
      winnerIds: first ? [first.playerId] : [],
    })
  }

  const nextBase: RoomState = {
    ...committedState,
    turn: committedState.turn + 1,
    turnSubmittedIds: [],
    consecutiveEmptyTurns: nextEmptyTurns,
    lastTurnClosedByTimeout: timedOut,
    endsAt: computeTurnEndsAt(committedState.settings.timeLimitSec, now),
  }
  return {
    ...nextBase,
    turnTargetIds: computeTurnTargetIds(nextBase),
  }
}

export function handleGuessTransition(
  prev: RoomState,
  vault: HostSecretVault,
  params: {
    playerId: string
    roundId: string
    reqId: string
    tokens: string[]
    submittedTurn: unknown
    now?: number
    onPrivateResult?: (targetPlayerId: string, result: PrivateTurnResult) => void
  },
): RoomState {
  const { playerId, roundId, reqId, tokens, submittedTurn } = params
  const now = params.now ?? Date.now()

  if (prev.phase !== 'playing') return prev
  if (roundId !== prev.roundId) return prev
  if (
    typeof submittedTurn !== 'number' ||
    !Number.isInteger(submittedTurn) ||
    submittedTurn < 1 ||
    submittedTurn !== prev.turn
  ) {
    return prev
  }
  if (!reqId || vault.processedReqIds.has(reqId)) return prev

  // Per-turn timer boundary: if current turn deadline passed, close current turn instead of accepting late guess
  if (prev.endsAt !== null && now >= prev.endsAt) {
    return closeTurnTransition(prev, vault, { now, timedOut: true })
  }

  const player = prev.players[playerId]
  if (!player || player.role !== 'player' || player.left || player.solvedAt !== null) return prev
  if (prev.turnSubmittedIds.includes(playerId) || vault.pendingTurnRows[playerId]) return prev
  if (
    prev.activeParticipantIds.length > 0 &&
    !prev.activeParticipantIds.includes(playerId)
  ) {
    return prev
  }
  if (prev.turnTargetIds.length > 0 && !prev.turnTargetIds.includes(playerId)) {
    return prev
  }

  const secretPuzzle =
    prev.format === 'duel1v1'
      ? vault.secretDuelPuzzles[playerId] ?? vault.secretPuzzle
      : vault.secretPuzzle
  if (!secretPuzzle || tokens.length !== secretPuzzle.tokens.length) return prev

  const allowed = getAllowedTokensFor(secretPuzzle.mode, secretPuzzle.subject)
  if (!tokens.every((t) => allowed.has(t))) return prev

  vault.processedReqIds.add(reqId)

  // Grade immediately into host-only pendingTurnRows (NOT public RoomState!)
  // and deliver immediate signal result ONLY to the submitting player via private channel!
  const signals = evaluateSignals(tokens, secretPuzzle.tokens)
  const solved = isAllGreen(signals)
  vault.pendingTurnRows[playerId] = {
    reqId,
    turn: prev.turn,
    tokens,
    signals,
    submittedAt: now,
  }
  params.onPrivateResult?.(playerId, {
    roundId: prev.roundId,
    turn: prev.turn,
    reqId,
    signals,
    isSolved: solved,
    submittedAt: now,
  })

  // Public state ONLY records that playerId submitted in Turn T (ZERO leak of signals/solve/score!)
  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: { ...player, connected: true, left: false },
  }
  const nextSubmittedIds = prev.turnSubmittedIds.includes(playerId)
    ? prev.turnSubmittedIds
    : [...prev.turnSubmittedIds, playerId]

  const afterSubmit: RoomState = {
    ...prev,
    players: nextPlayers,
    turnSubmittedIds: nextSubmittedIds,
    consecutiveEmptyTurns: 0,
    // Keep lastTurnClosedByTimeout intact for the rest of Turn T so other players don't miss the turn-start banner (P2-1)
  }

  // Wait for ALL targets in Turn T to finish before closing Turn T & committing public results!
  const waitingTargets = getWaitingTurnTargets(afterSubmit)
  const allTargetsSubmitted =
    waitingTargets.length > 0 &&
    waitingTargets.every((p) => nextSubmittedIds.includes(p.playerId))

  if (allTargetsSubmitted) {
    return closeTurnTransition(afterSubmit, vault, { now, timedOut: false })
  }

  return afterSubmit
}

/**
 * Helper to transition 1:1 duel from `crafting` -> `playing` as soon as BOTH locked participants
 * have valid crafts saved (never gets stuck due to transient mobile presence flickers!).
 */
export function maybeStartDuelFromCrafts(
  prev: RoomState,
  vault: HostSecretVault,
  now = Date.now(),
): RoomState {
  if (prev.format !== 'duel1v1' || prev.phase !== 'crafting') return prev
  if (prev.activeParticipantIds.length !== 2) return prev

  const [idA, idB] = prev.activeParticipantIds
  const pA = prev.players[idA]
  const pB = prev.players[idB]
  const craftA = vault.secretDuelCrafts[idA]
  const craftB = vault.secretDuelCrafts[idB]

  if (!pA || !pB || pA.left || pB.left || !pA.craftedReady || !pB.craftedReady || !craftA || !craftB) {
    return prev
  }

  const puzzleForA: Puzzle = {
    id: `duel-${idB}-${now}`,
    mode: craftB.mode,
    subject: craftB.subject,
    unit: '1:1 출제 대결',
    title: `${pB.name} 출제 수식`,
    tokens: craftB.tokens,
  }
  const puzzleForB: Puzzle = {
    id: `duel-${idA}-${now}`,
    mode: craftA.mode,
    subject: craftA.subject,
    unit: '1:1 출제 대결',
    title: `${pA.name} 출제 수식`,
    tokens: craftA.tokens,
  }

  vault.secretDuelPuzzles = {
    [idA]: puzzleForA,
    [idB]: puzzleForB,
  }
  vault.hostFullRows = {}
  vault.pendingTurnRows = {}
  vault.processedReqIds.clear()

  const roundId = `r-${prev.round + 1}-${now}`

  return {
    ...prev,
    phase: 'playing',
    round: prev.round + 1,
    roundId,
    turn: 1,
    turnTargetIds: [idA, idB],
    turnSubmittedIds: [],
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: null,
    roundWinnerIds: [],
    publicPuzzle: null,
    revealedAnswer: null,
    duelPublicPuzzles: {
      [idA]: toPublicPuzzle(puzzleForA),
      [idB]: toPublicPuzzle(puzzleForB),
    },
    duelRevealedAnswers: {},
    activeParticipantIds: [idA, idB],
    roundStartedAt: now,
    endsAt: computeTurnEndsAt(prev.settings.timeLimitSec, now),
    players: prev.players,
  }
}

export function handlePresenceTransition(
  prev: RoomState,
  vault: HostSecretVault,
  presenceMap: Record<string, { online: boolean; ts: number }>,
  now = Date.now(),
): RoomState {
  let changed = false
  const nextPlayers = { ...prev.players }
  for (const [pid, info] of Object.entries(presenceMap)) {
    const p = nextPlayers[pid]
    if (p && !p.isSeedSlot && p.connected !== info.online) {
      nextPlayers[pid] = { ...p, connected: info.online }
      changed = true
    }
  }
  if (!changed) return prev

  const updated: RoomState = { ...prev, players: nextPlayers }

  if (updated.format === 'duel1v1' && updated.phase === 'crafting') {
    return maybeStartDuelFromCrafts(updated, vault, now)
  }

  return updated
}

export function handleLeaveTransition(
  prev: RoomState,
  vault: HostSecretVault,
  playerId: string,
  now = Date.now(),
): RoomState {
  const existing = prev.players[playerId]
  if (!existing || existing.isSeedSlot) return prev

  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: { ...existing, connected: false, left: true },
  }
  const nextTurnTargets = prev.turnTargetIds.filter((id) => id !== playerId)
  const updated: RoomState = {
    ...prev,
    players: nextPlayers,
    turnTargetIds: nextTurnTargets,
  }

  // If a locked 1:1 duel participant explicitly leaves during crafting, abort crafting cleanly back to lobby
  if (
    updated.format === 'duel1v1' &&
    updated.phase === 'crafting' &&
    updated.activeParticipantIds.includes(playerId)
  ) {
    vault.secretDuelCrafts = {}
    const resetPlayers: Record<string, PlayerProgress> = {}
    for (const [id, p] of Object.entries(updated.players)) {
      resetPlayers[id] = { ...p, craftedReady: false }
    }
    return {
      ...updated,
      phase: 'lobby',
      turn: 0,
      turnTargetIds: [],
      turnSubmittedIds: [],
      activeParticipantIds: [],
      players: resetPlayers,
    }
  }

  if (updated.phase !== 'playing') return updated

  // P1-1 & P1-3: Never end the round before remaining turn targets finish Turn T!
  // Only close the turn if 0 targets remain OR every remaining target has already submitted!
  const remainingTargets = nextTurnTargets
    .map((id) => updated.players[id])
    .filter(
      (p): p is PlayerProgress =>
        Boolean(p && p.role === 'player' && !p.isSeedSlot && !p.left && p.solvedAt === null),
    )

  if (remainingTargets.length === 0) {
    // 0 targets left in Turn T: closeTurnTransition commits any pending rows and ends/cancels cleanly!
    return closeTurnTransition(updated, vault, { now, timedOut: false })
  }

  if (remainingTargets.every((p) => updated.turnSubmittedIds.includes(p.playerId))) {
    return closeTurnTransition(updated, vault, { now, timedOut: false })
  }

  // Remaining player(s) still need to finish Turn T — keep Turn T open!
  return updated
}

export function startRoundTransition(
  prev: RoomState,
  vault: HostSecretVault,
  puzzle: Puzzle,
  now = Date.now(),
): RoomState {
  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.pendingTurnRows = {}
  vault.processedReqIds.clear()

  const nextRound = prev.round + 1
  const roundId = `r-${nextRound}-${now}`
  const resetPlayers: Record<string, PlayerProgress> = {}
  const activeIds: string[] = []
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = {
      ...p,
      roundScore: 0,
      rows: [],
      solvedAt: null,
      solvedTurn: null,
      solveRank: null,
    }
    if (p.role === 'player' && !p.isSeedSlot && !p.left) {
      activeIds.push(id)
    }
  }
  const nextBase: RoomState = {
    ...prev,
    phase: 'playing',
    round: nextRound,
    roundId,
    turn: 1,
    turnTargetIds: [],
    turnSubmittedIds: [],
    // Keep 0 until first solve closes so players joining before first submission get distinct sequential ranks (P1-4)
    roundParticipantCount: 0,
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: null,
    roundWinnerIds: [],
    publicPuzzle: toPublicPuzzle(puzzle),
    revealedAnswer: null,
    roundStartedAt: now,
    endsAt: computeTurnEndsAt(prev.settings.timeLimitSec, now),
    activeParticipantIds: activeIds,
    players: resetPlayers,
  }
  return {
    ...nextBase,
    turnTargetIds: computeTurnTargetIds(nextBase),
  }
}

export function startTournamentMatchTransition(
  prev: RoomState,
  vault: HostSecretVault,
  matchId: string,
  puzzle: Puzzle,
  now = Date.now(),
): RoomState {
  if (!prev.bracket || prev.bracket.activeMatchId) return prev
  const target = prev.bracket.matches.find((m) => m.id === matchId)
  if (!target || target.status !== 'ready' || !target.playerAId || !target.playerBId) return prev

  const realA = resolveSlotPlayerId(prev.players, target.playerAId)
  const realB = resolveSlotPlayerId(prev.players, target.playerBId)
  if (!realA || !realB || realA === realB) return prev
  const contestants = [realA, realB]

  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.pendingTurnRows = {}
  vault.processedReqIds.clear()

  const endsAt = computeTurnEndsAt(prev.settings.timeLimitSec, now)
  const nextRound = prev.round + 1
  const roundId = `m-${matchId}-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, left: false, rows: [], solvedAt: null, solvedTurn: null, solveRank: null, roundScore: 0 }
      : p
  }

  const nextBase: RoomState = {
    ...prev,
    phase: 'playing',
    round: nextRound,
    roundId,
    turn: 1,
    turnTargetIds: [],
    turnSubmittedIds: [],
    roundParticipantCount: contestants.length,
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: null,
    roundWinnerIds: [],
    publicPuzzle: toPublicPuzzle(puzzle),
    revealedAnswer: null,
    roundStartedAt: now,
    endsAt,
    activeParticipantIds: contestants,
    players: resetPlayers,
    bracket: {
      ...prev.bracket,
      activeMatchId: matchId,
      matches: prev.bracket.matches.map((m) =>
        m.id === matchId
          ? { ...m, status: 'active', startedAt: now, ...(endsAt !== null ? { endsAt } : {}) }
          : m,
      ),
    },
  }
  return {
    ...nextBase,
    turnTargetIds: computeTurnTargetIds(nextBase),
  }
}

export function rematchTournamentMatchTransition(
  prev: RoomState,
  vault: HostSecretVault,
  matchId: string,
  puzzle: Puzzle,
  now = Date.now(),
): RoomState {
  if (!prev.bracket) return prev
  if (prev.bracket.activeMatchId && prev.bracket.activeMatchId !== matchId) return prev
  const target = prev.bracket.matches.find((m) => m.id === matchId)
  if (!target || !target.playerAId || !target.playerBId) return prev
  if (target.status !== 'active' && target.status !== 'done') return prev

  const realA = resolveSlotPlayerId(prev.players, target.playerAId)
  const realB = resolveSlotPlayerId(prev.players, target.playerBId)
  if (!realA || !realB || realA === realB) return prev
  const contestants = [realA, realB]

  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.pendingTurnRows = {}
  vault.processedReqIds.clear()

  const endsAt = computeTurnEndsAt(prev.settings.timeLimitSec, now)
  const roundId = `m-${matchId}-re-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, left: false, rows: [], solvedAt: null, solvedTurn: null, solveRank: null, roundScore: 0 }
      : p
  }

  const nextBase: RoomState = {
    ...prev,
    phase: 'playing',
    round: prev.round + 1,
    roundId,
    turn: 1,
    turnTargetIds: [],
    turnSubmittedIds: [],
    roundParticipantCount: contestants.length,
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: null,
    roundWinnerIds: [],
    publicPuzzle: toPublicPuzzle(puzzle),
    revealedAnswer: null,
    roundStartedAt: now,
    endsAt,
    activeParticipantIds: contestants,
    players: resetPlayers,
    bracket: {
      ...prev.bracket,
      activeMatchId: matchId,
      matches: prev.bracket.matches.map((m) =>
        m.id === matchId
          ? {
              ...m,
              status: 'active',
              winnerId: null,
              startedAt: now,
              ...(endsAt !== null ? { endsAt } : {}),
            }
          : m,
      ),
    },
  }
  return {
    ...nextBase,
    turnTargetIds: computeTurnTargetIds(nextBase),
  }
}

export function forceMatchWinnerTransition(
  prev: RoomState,
  vault: HostSecretVault,
  matchId: string,
  winnerSlotId: string,
): RoomState {
  if (!prev.bracket) return prev
  const target = prev.bracket.matches.find((m) => m.id === matchId)
  if (!target || target.status !== 'active') return prev
  if (winnerSlotId !== target.playerAId && winnerSlotId !== target.playerBId) return prev

  vault.pendingTurnRows = {}

  const nextBracket = completeTournamentMatch(prev.bracket, matchId, winnerSlotId)
  const winnerPlayerId = resolveSlotPlayerId(prev.players, winnerSlotId)
  return buildRoundEndState(
    { ...prev, bracket: nextBracket },
    vault.secretPuzzle,
    vault.secretDuelPuzzles,
    {
      explicitPhase: nextBracket.championId ? 'finished' : 'round-result',
      outcome: 'win',
      winnerIds: winnerPlayerId ? [winnerPlayerId] : [],
    },
  )
}

export function startDuelCraftingTransition(
  prev: RoomState,
  vault: HostSecretVault,
  now = Date.now(),
): RoomState {
  const eligible = Object.values(prev.players)
    .filter((p) => p.role === 'player' && !p.isSeedSlot && !p.left)
    .sort((a, b) => {
      if (a.playerId === prev.hostId) return -1
      if (b.playerId === prev.hostId) return 1
      if (a.connected !== b.connected) return a.connected ? -1 : 1
      return 0
    })

  if (eligible.length < 2) return prev
  const lockedDuelPair = [eligible[0].playerId, eligible[1].playerId]

  vault.secretPuzzle = null
  vault.secretDuelPuzzles = {}
  vault.secretDuelCrafts = {}
  vault.hostFullRows = {}
  vault.pendingTurnRows = {}
  vault.processedReqIds.clear()

  const nextPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    nextPlayers[id] = {
      ...p,
      rows: [],
      solvedAt: null,
      solvedTurn: null,
      solveRank: null,
      roundScore: 0,
      craftedReady: false,
    }
  }

  return {
    ...prev,
    phase: 'crafting',
    roundId: `craft-${prev.round + 1}-${now}`,
    turn: 0,
    turnTargetIds: [],
    turnSubmittedIds: [],
    roundParticipantCount: 2,
    consecutiveEmptyTurns: 0,
    lastTurnClosedByTimeout: false,
    roundOutcome: null,
    roundWinnerIds: [],
    publicPuzzle: null,
    revealedAnswer: null,
    duelPublicPuzzles: {},
    duelRevealedAnswers: {},
    activeParticipantIds: lockedDuelPair,
    endsAt: null,
    players: nextPlayers,
  }
}

export function handleCraftTransition(
  prev: RoomState,
  vault: HostSecretVault,
  params: {
    playerId: string
    craftSessionId?: string
    tokens: string[]
    mode: GameMode
    subject: SubjectId
    now?: number
  },
): RoomState {
  const { playerId, craftSessionId, tokens, mode, subject } = params
  const now = params.now ?? Date.now()

  if (prev.phase !== 'crafting') return prev
  if (craftSessionId && craftSessionId !== prev.roundId) return prev
  const player = prev.players[playerId]
  if (!player || player.role !== 'player' || player.left) return prev
  if (player.craftedReady || vault.secretDuelCrafts[playerId]) return prev

  if (prev.activeParticipantIds.length !== 2 || !prev.activeParticipantIds.includes(playerId)) {
    return prev
  }

  if (mode !== prev.settings.mode) return prev
  if (mode === 'classic') {
    const check = validateClassicEquation(tokens)
    if (!check.valid) return prev
  } else {
    if (subject !== prev.settings.subject || subject === 'all') return prev
    const check = validateHighSchoolSyntax(tokens, subject, prev.settings.duelTokenLength)
    if (!check.valid) return prev
  }

  vault.secretDuelCrafts[playerId] = { tokens, mode, subject }
  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: { ...player, connected: true, left: false, craftedReady: true },
  }

  const withCraft: RoomState = { ...prev, players: nextPlayers }
  return maybeStartDuelFromCrafts(withCraft, vault, now)
}
