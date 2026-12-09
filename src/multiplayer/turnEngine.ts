import { CLASSIC_ALL_TOKENS, validateClassicEquation } from '../engine/classic'
import { getHighSchoolKeyGroups, validateHighSchoolSyntax } from '../engine/highschool'
import { evaluateSignals, isAllGreen } from '../engine/signal'
import type { GameMode, Puzzle, SignalColor, SubjectId } from '../engine/types'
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
  hostFullRows: Record<string, HostFullRow[]>
  processedReqIds: Set<string>
}

export function createEmptyHostVault(): HostSecretVault {
  return {
    secretPuzzle: null,
    secretDuelPuzzles: {},
    secretDuelCrafts: {},
    hostFullRows: {},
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
  // In 1:1 duel & tournament, always lock all unsolved contestants even if mobile socket briefly flickers
  if (state.format === 'duel1v1' || state.format === 'tournament') {
    return getActivePlayers(state, { unsolvedOnly: true, connectedOnly: false }).map(
      (p) => p.playerId,
    )
  }
  // In 1 vs N and group rooms, prefer connected unsolved active players (fallback to all unsolved non-left if all momentarily flickered)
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
 * Transient mobile disconnects do NOT remove a player mid-turn (prevents others from bypassing turn locks);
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
        Boolean(p && p.role === 'player' && !p.isSeedSlot && !p.left),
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
    roundOutcome: opts.outcome ?? prev.roundOutcome ?? null,
    roundWinnerIds: opts.winnerIds ?? prev.roundWinnerIds ?? [],
    revealedAnswer,
    duelRevealedAnswers,
  }
}

/**
 * Close the current turn (all targets submitted, per-turn timer expired, or host forced turn close)
 * and either resolve win/draw/timeout or open Turn T+1 with a fresh per-turn timer.
 */
export function closeTurnTransition(
  prev: RoomState,
  vault: HostSecretVault,
  opts: { now?: number; timedOut?: boolean } = {},
): RoomState {
  if (prev.phase !== 'playing') return prev
  const now = opts.now ?? Date.now()
  const timedOut = Boolean(opts.timedOut)

  const hadSubmissions = prev.turnSubmittedIds.length > 0
  const nextEmptyTurns = timedOut && !hadSubmissions ? (prev.consecutiveEmptyTurns ?? 0) + 1 : 0

  // 1) Non-classroom modes (group, duel1v1, tournament): fewest turns wins; same-turn tie = DRAW -> rematch!
  if (prev.format !== 'classroom') {
    const activeNonLeft = getActivePlayers(prev)
    const solvedThisTurn = activeNonLeft.filter((p) => p.solvedTurn === prev.turn)

    if (solvedThisTurn.length === 1) {
      const winner = solvedThisTurn[0]
      const earned = 100
      const nextPlayers: Record<string, PlayerProgress> = {
        ...prev.players,
        [winner.playerId]: {
          ...winner,
          solveRank: 1,
          roundScore: earned,
          totalScore: winner.totalScore + earned,
        },
      }
      const scoredState: RoomState = { ...prev, players: nextPlayers }

      if (prev.format === 'tournament' && prev.bracket?.activeMatchId) {
        const activeMatch = prev.bracket.matches.find((m) => m.id === prev.bracket?.activeMatchId)
        if (activeMatch) {
          const slotAPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerAId)
          const slotBPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerBId)
          const winSlot =
            winner.playerId === slotAPlayer
              ? activeMatch.playerAId
              : winner.playerId === slotBPlayer
                ? activeMatch.playerBId
                : null
          if (winSlot) {
            const nextBracket = completeTournamentMatch(prev.bracket, activeMatch.id, winSlot)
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
      // Same-turn tie: DRAW! Keep tournament activeMatchId open so host launches a rematch cleanly
      return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
        explicitPhase: 'round-result',
        outcome: 'draw',
        winnerIds: solvedThisTurn.map((p) => p.playerId),
      })
    }

    // Nobody solved this turn
    if (timedOut && nextEmptyTurns >= 2) {
      return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
        explicitPhase: 'round-result',
        outcome: 'timeout',
        winnerIds: [],
      })
    }

    const nextBase: RoomState = {
      ...prev,
      turn: prev.turn + 1,
      turnSubmittedIds: [],
      consecutiveEmptyTurns: nextEmptyTurns,
      endsAt: computeTurnEndsAt(prev.settings.timeLimitSec, now),
    }
    return {
      ...nextBase,
      turnTargetIds: computeTurnTargetIds(nextBase),
    }
  }

  // 2) Classroom (1 vs N) mode: sequential N-player ranking; ends as soon as <= 1 unsolved remains
  const activeNonLeft = getActivePlayers(prev)
  const remainingUnsolved = activeNonLeft.filter((p) => p.solvedAt === null)
  const shouldEndClassroom =
    (activeNonLeft.length >= 2 && remainingUnsolved.length <= 1) ||
    (activeNonLeft.length === 1 && remainingUnsolved.length === 0)

  if (shouldEndClassroom) {
    const first = findScopedFirstSolver(prev)
    return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
      outcome: first ? 'win' : 'timeout',
      winnerIds: first ? [first.playerId] : [],
    })
  }

  if (timedOut && nextEmptyTurns >= 2) {
    const first = findScopedFirstSolver(prev)
    return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
      outcome: first ? 'win' : 'timeout',
      winnerIds: first ? [first.playerId] : [],
    })
  }

  const nextBase: RoomState = {
    ...prev,
    turn: prev.turn + 1,
    turnSubmittedIds: [],
    consecutiveEmptyTurns: nextEmptyTurns,
    endsAt: computeTurnEndsAt(prev.settings.timeLimitSec, now),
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
  if (prev.turnSubmittedIds.includes(playerId)) return prev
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

  // Grade IMMEDIATELY so the submitting player sees their own Green/Yellow/Red signals right away!
  const signals = evaluateSignals(tokens, secretPuzzle.tokens)
  const solved = isAllGreen(signals)
  const prevFull = vault.hostFullRows[playerId] ?? []
  vault.hostFullRows[playerId] = [
    ...prevFull,
    {
      reqId,
      turn: prev.turn,
      tokens,
      signals,
      submittedAt: now,
    },
  ]

  let updatedPlayer: PlayerProgress = {
    ...player,
    connected: true,
    left: false,
  }

  let nextRoundParticipantCount = prev.roundParticipantCount ?? 0

  if (solved) {
    if (prev.format === 'classroom') {
      // 1 vs N: speed matters! Lock participant count so late joiners NEVER invert sequential rank scores
      const activeIds =
        prev.activeParticipantIds.length > 0
          ? prev.activeParticipantIds
          : Object.values(prev.players)
              .filter((p) => p.role === 'player' && !p.isSeedSlot)
              .map((p) => p.playerId)
      const lockedTotal =
        nextRoundParticipantCount > 0 ? nextRoundParticipantCount : Math.max(1, activeIds.length)
      nextRoundParticipantCount = lockedTotal
      const alreadySolvedCount = activeIds.filter(
        (id) => prev.players[id]?.solvedAt !== null && prev.players[id]?.solvedAt !== undefined,
      ).length
      const solveRank = alreadySolvedCount + 1
      const earned = calculateSequentialRankScore(solveRank, lockedTotal)
      updatedPlayer = {
        ...updatedPlayer,
        solvedAt: now,
        solvedTurn: prev.turn,
        solveRank,
        roundScore: earned,
        totalScore: player.totalScore + earned,
      }
    } else {
      // group, duel1v1, tournament: mark solvedTurn = prev.turn, defer win/draw decision until turn closes!
      updatedPlayer = {
        ...updatedPlayer,
        solvedAt: now,
        solvedTurn: prev.turn,
      }
    }
  }

  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: updatedPlayer,
  }

  const nextSubmittedIds = prev.turnSubmittedIds.includes(playerId)
    ? prev.turnSubmittedIds
    : [...prev.turnSubmittedIds, playerId]

  const afterSubmit: RoomState = {
    ...prev,
    players: nextPlayers,
    roundParticipantCount: nextRoundParticipantCount,
    turnSubmittedIds: nextSubmittedIds,
    consecutiveEmptyTurns: 0,
  }

  // 1 vs N immediate early round end when only 1 unsolved player remains (or solo player solved)
  if (prev.format === 'classroom' && solved) {
    const activeNonLeft = getActivePlayers(afterSubmit)
    const remainingUnsolved = activeNonLeft.filter((p) => p.solvedAt === null)
    if (
      (activeNonLeft.length >= 2 && remainingUnsolved.length <= 1) ||
      (activeNonLeft.length === 1 && remainingUnsolved.length === 0)
    ) {
      const first = findScopedFirstSolver(afterSubmit)
      return buildRoundEndState(afterSubmit, vault.secretPuzzle, vault.secretDuelPuzzles, {
        outcome: 'win',
        winnerIds: first ? [first.playerId] : [playerId],
      })
    }
  }

  // Check if ALL targets for the current turn have now submitted
  const waitingTargets = getWaitingTurnTargets(afterSubmit)
  const allTargetsSubmitted =
    waitingTargets.length > 0 &&
    waitingTargets.every((p) => nextSubmittedIds.includes(p.playerId))

  if (allTargetsSubmitted) {
    return closeTurnTransition(afterSubmit, vault, { now, timedOut: false })
  }

  // Player sees own signals immediately while staying turn-locked waiting for remaining targets!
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

  // Defensive recovery: if a 1:1 crafting room had both crafts ready when presence updated, start immediately
  if (updated.format === 'duel1v1' && updated.phase === 'crafting') {
    return maybeStartDuelFromCrafts(updated, vault, now)
  }

  // Note: Do NOT auto-skip an active turn on transient presence offline flicker
  // (prevents mobile sleep/tab-switch from letting others bypass turn lock).
  // Per-turn timer, explicit leave_room, or host force-close handles dropped players cleanly!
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

  // In 1 vs N, if leaving drops remaining unsolved to <= 1 (and at least 1 solved across active participants), end round cleanly
  if (updated.format === 'classroom') {
    const activeNonLeft = getActivePlayers(updated)
    const remainingUnsolved = activeNonLeft.filter((p) => p.solvedAt === null)
    const first = findScopedFirstSolver(updated)
    if (first && remainingUnsolved.length <= 1) {
      return buildRoundEndState(updated, vault.secretPuzzle, vault.secretDuelPuzzles, {
        outcome: 'win',
        winnerIds: [first.playerId],
      })
    }
  }

  // If all remaining targets for this turn have already submitted, advance/close the turn immediately
  const waitingTargets = getWaitingTurnTargets(updated)
  if (
    waitingTargets.length > 0 &&
    waitingTargets.every((p) => updated.turnSubmittedIds.includes(p.playerId))
  ) {
    return closeTurnTransition(updated, vault, { now, timedOut: false })
  }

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
    roundParticipantCount: activeIds.length,
    consecutiveEmptyTurns: 0,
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
  // Guard against same real player assigned to both slots (prevents self-draw bug)
  if (!realA || !realB || realA === realB) return prev
  const contestants = [realA, realB]

  // Mutate host secret vault ONLY after all transition guards pass!
  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.processedReqIds.clear()

  const endsAt = computeTurnEndsAt(prev.settings.timeLimitSec, now)
  const nextRound = prev.round + 1
  const roundId = `m-${matchId}-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, rows: [], solvedAt: null, solvedTurn: null, solveRank: null, roundScore: 0 }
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
  // Guard against same real player assigned to both slots (prevents self-draw bug)
  if (!realA || !realB || realA === realB) return prev
  const contestants = [realA, realB]

  // Mutate host secret vault ONLY after all transition guards pass!
  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.processedReqIds.clear()
  const endsAt = computeTurnEndsAt(prev.settings.timeLimitSec, now)
  const roundId = `m-${matchId}-re-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, rows: [], solvedAt: null, solvedTurn: null, solveRank: null, roundScore: 0 }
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
  // Lock exactly 2 non-left players (prioritizing host and connected players)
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
  // Reject stale crafts from an earlier crafting session
  if (craftSessionId && craftSessionId !== prev.roundId) return prev
  const player = prev.players[playerId]
  if (!player || player.role !== 'player' || player.left) return prev
  // Strictly accept only the first valid craft per participant (never overwrite already-accepted craft)
  if (player.craftedReady || vault.secretDuelCrafts[playerId]) return prev

  // Only accept crafts from the 2 locked duel participants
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

  // Receiving a valid craft proves the player is online (prevents iOS Safari presence race!)
  vault.secretDuelCrafts[playerId] = { tokens, mode, subject }
  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: { ...player, connected: true, left: false, craftedReady: true },
  }

  const withCraft: RoomState = { ...prev, players: nextPlayers }
  return maybeStartDuelFromCrafts(withCraft, vault, now)
}
