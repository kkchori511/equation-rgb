import { CLASSIC_ALL_TOKENS, validateClassicEquation } from '../engine/classic'
import { getHighSchoolKeyGroups, validateHighSchoolSyntax } from '../engine/highschool'
import { evaluateSignals, isAllGreen } from '../engine/signal'
import type { GameMode, Puzzle, SignalColor, SubjectId } from '../engine/types'
import { calculateClassroomScore, completeTournamentMatch } from './tournament'
import type {
  PlayerProgress,
  PublicPuzzle,
  RevealedAnswer,
  RoomState,
} from './types'

export interface HostFullRow {
  reqId?: string
  tokens: string[]
  signals: SignalColor[]
  submittedAt: number
}

export interface PendingTurnGuess {
  reqId: string
  tokens: string[]
  submittedAt: number
}

export interface HostSecretVault {
  secretPuzzle: Puzzle | null
  secretDuelPuzzles: Record<string, Puzzle>
  secretDuelCrafts: Record<string, { tokens: string[]; mode: GameMode; subject: SubjectId }>
  hostFullRows: Record<string, HostFullRow[]>
  pendingTurnGuesses: Record<string, PendingTurnGuess>
  processedReqIds: Set<string>
}

export function createEmptyHostVault(): HostSecretVault {
  return {
    secretPuzzle: null,
    secretDuelPuzzles: {},
    secretDuelCrafts: {},
    hostFullRows: {},
    pendingTurnGuesses: {},
    processedReqIds: new Set<string>(),
  }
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

export function getActiveConnectedPlayers(
  state: RoomState,
  unsolvedOnly: boolean,
): PlayerProgress[] {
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
            p.connected &&
            (!unsolvedOnly || p.solvedAt === null),
        ),
    )
}

/** Compute the locked participant snapshot for a newly opened turn */
export function computeTurnTargetIds(state: RoomState): string[] {
  return getActiveConnectedPlayers(state, true).map((p) => p.playerId)
}

/** Connected unsolved players currently waited on to close the active turn */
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
        Boolean(p && p.role === 'player' && !p.isSeedSlot && p.connected && p.solvedAt === null),
    )
}

export function buildRoundEndState(
  prev: RoomState,
  secretPuzzle: Puzzle | null,
  secretDuelPuzzles: Record<string, Puzzle>,
  explicitPhase?: 'round-result' | 'finished',
): RoomState {
  const revealedAnswer: RevealedAnswer | null = secretPuzzle
    ? { tokens: secretPuzzle.tokens, explanation: secretPuzzle.explanation }
    : prev.revealedAnswer

  const duelRevealedAnswers: Record<string, RevealedAnswer> = {}
  for (const [pid, puz] of Object.entries(secretDuelPuzzles)) {
    duelRevealedAnswers[pid] = { tokens: puz.tokens, explanation: puz.explanation }
  }

  const nextPhase =
    explicitPhase ??
    (prev.format === 'classroom' && prev.round >= prev.settings.totalRounds
      ? 'finished'
      : 'round-result')

  return {
    ...prev,
    phase: nextPhase,
    turnTargetIds: [],
    turnSubmittedIds: [],
    revealedAnswer,
    duelRevealedAnswers,
  }
}

export function resolveTurnTransition(prev: RoomState, vault: HostSecretVault): RoomState {
  const entries = Object.entries(vault.pendingTurnGuesses).sort(
    (a, b) => a[1].submittedAt - b[1].submittedAt,
  )
  if (entries.length === 0) return prev

  let nextPlayers: Record<string, PlayerProgress> = { ...prev.players }
  let nextBracket = prev.bracket

  // Scope solveRank count strictly to current round/match participants (prevents cross-match rank bleed in tournament)
  const scopedIds =
    prev.activeParticipantIds.length > 0
      ? prev.activeParticipantIds
      : Object.keys(nextPlayers)
  let alreadySolvedCount = scopedIds.filter((id) => nextPlayers[id]?.solvedAt !== null && nextPlayers[id]?.solvedAt !== undefined).length

  let tournamentWinnerSlotId: string | null = null
  let tournamentMatchId: string | null = null

  for (const [pid, submission] of entries) {
    const player = nextPlayers[pid]
    if (!player || player.role !== 'player' || player.solvedAt !== null) continue
    const secretPuzzle =
      prev.format === 'duel1v1'
        ? vault.secretDuelPuzzles[pid] ?? vault.secretPuzzle
        : vault.secretPuzzle
    if (!secretPuzzle || submission.tokens.length !== secretPuzzle.tokens.length) continue

    const signals = evaluateSignals(submission.tokens, secretPuzzle.tokens)
    const solved = isAllGreen(signals)

    const prevFull = vault.hostFullRows[pid] ?? []
    const nextFull: HostFullRow[] = [
      ...prevFull,
      {
        reqId: submission.reqId,
        tokens: submission.tokens,
        signals,
        submittedAt: submission.submittedAt,
      },
    ]
    vault.hostFullRows[pid] = nextFull

    const solveRank = solved ? ++alreadySolvedCount : null
    const elapsedMs = prev.roundStartedAt ? Math.max(0, submission.submittedAt - prev.roundStartedAt) : 0
    const earned = solved
      ? calculateClassroomScore({
          rank: solveRank!,
          elapsedMs,
          timeLimitSec: prev.settings.timeLimitSec,
          attempts: nextFull.length,
        })
      : 0

    nextPlayers = {
      ...nextPlayers,
      [pid]: {
        ...player,
        solvedAt: solved ? submission.submittedAt : null,
        solveRank,
        roundScore: earned,
        totalScore: player.totalScore + earned,
      },
    }

    // Tournament: earliest solver in this simultaneous turn (host receive time, then processing order) wins the match
    if (
      prev.format === 'tournament' &&
      solved &&
      !tournamentWinnerSlotId &&
      prev.bracket?.activeMatchId
    ) {
      const activeMatch = prev.bracket.matches.find((m) => m.id === prev.bracket?.activeMatchId)
      if (activeMatch) {
        const slotAPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerAId)
        const slotBPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerBId)
        const winSlot =
          pid === slotAPlayer
            ? activeMatch.playerAId
            : pid === slotBPlayer
              ? activeMatch.playerBId
              : null
        if (winSlot) {
          tournamentWinnerSlotId = winSlot
          tournamentMatchId = activeMatch.id
        }
      }
    }
  }

  vault.pendingTurnGuesses = {}

  const baseForNextTurn: RoomState = {
    ...prev,
    turn: prev.turn + 1,
    turnSubmittedIds: [],
    players: nextPlayers,
    bracket: nextBracket,
  }
  const advancedBase: RoomState = {
    ...baseForNextTurn,
    turnTargetIds: computeTurnTargetIds(baseForNextTurn),
  }

  if (prev.format === 'tournament' && tournamentWinnerSlotId && tournamentMatchId && prev.bracket) {
    nextBracket = completeTournamentMatch(prev.bracket, tournamentMatchId, tournamentWinnerSlotId)
    return buildRoundEndState(
      { ...advancedBase, bracket: nextBracket },
      vault.secretPuzzle,
      vault.secretDuelPuzzles,
      nextBracket.championId ? 'finished' : 'round-result',
    )
  }

  if (prev.format !== 'tournament') {
    const activeConnected = getActiveConnectedPlayers(advancedBase, false)
    if (activeConnected.length > 0 && activeConnected.every((p) => p.solvedAt !== null)) {
      return buildRoundEndState(
        advancedBase,
        vault.secretPuzzle,
        vault.secretDuelPuzzles,
      )
    }
  }

  return advancedBase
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
  // Require strict positive integer turn matching current room turn (prevents stale/legacy cross-turn injection)
  if (
    typeof submittedTurn !== 'number' ||
    !Number.isInteger(submittedTurn) ||
    submittedTurn < 1 ||
    submittedTurn !== prev.turn
  ) {
    return prev
  }
  if (!reqId || vault.processedReqIds.has(reqId)) return prev

  // Unified deadline boundary (now >= endsAt matches the host timeout watcher)
  if (prev.endsAt && now >= prev.endsAt) {
    const flushed =
      Object.keys(vault.pendingTurnGuesses).length > 0
        ? resolveTurnTransition(prev, vault)
        : prev
    if (flushed.phase !== 'playing') return flushed
    return buildRoundEndState(flushed, vault.secretPuzzle, vault.secretDuelPuzzles)
  }

  const player = prev.players[playerId]
  if (!player || player.role !== 'player' || player.solvedAt !== null) return prev
  if (vault.pendingTurnGuesses[playerId]) return prev
  if (
    prev.activeParticipantIds.length > 0 &&
    !prev.activeParticipantIds.includes(playerId)
  ) {
    return prev
  }
  // Late joiners wait for the next turn when the current turn already has locked targets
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
  vault.pendingTurnGuesses[playerId] = { reqId, tokens, submittedAt: now }

  const nextSubmittedIds = prev.turnSubmittedIds.includes(playerId)
    ? prev.turnSubmittedIds
    : [...prev.turnSubmittedIds, playerId]

  const withPending: RoomState = {
    ...prev,
    turnSubmittedIds: nextSubmittedIds,
  }

  const waitingUnsolved = getWaitingTurnTargets(withPending)
  const allReady =
    waitingUnsolved.length > 0 &&
    waitingUnsolved.every((p) => Boolean(vault.pendingTurnGuesses[p.playerId]))

  if (allReady) {
    return resolveTurnTransition(withPending, vault)
  }

  return withPending
}

export function handlePresenceTransition(
  prev: RoomState,
  vault: HostSecretVault,
  presenceMap: Record<string, { online: boolean; ts: number }>,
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
  if (updated.phase !== 'playing') return updated

  const pendingCount = Object.keys(vault.pendingTurnGuesses).length
  const waitingUnsolved = getWaitingTurnTargets(updated)

  if (pendingCount > 0) {
    // Flush if every remaining connected turn target has submitted OR if 0 connected targets remain
    if (
      waitingUnsolved.length === 0 ||
      waitingUnsolved.every((p) => Boolean(vault.pendingTurnGuesses[p.playerId]))
    ) {
      return resolveTurnTransition(updated, vault)
    }
  } else if (updated.format !== 'tournament') {
    // If all remaining connected active players have already solved and the last unsolved player disconnected, close round cleanly
    const activeConnected = getActiveConnectedPlayers(updated, false)
    if (activeConnected.length > 0 && activeConnected.every((p) => p.solvedAt !== null)) {
      return buildRoundEndState(updated, vault.secretPuzzle, vault.secretDuelPuzzles)
    }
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
  vault.pendingTurnGuesses = {}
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
      solveRank: null,
    }
    if (p.role === 'player' && !p.isSeedSlot) {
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
    publicPuzzle: toPublicPuzzle(puzzle),
    revealedAnswer: null,
    roundStartedAt: now,
    endsAt: now + prev.settings.timeLimitSec * 1000,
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

  // Mutate host secret vault ONLY after all transition guards pass!
  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.pendingTurnGuesses = {}
  vault.processedReqIds.clear()

  const realA = resolveSlotPlayerId(prev.players, target.playerAId)
  const realB = resolveSlotPlayerId(prev.players, target.playerBId)
  const contestants = [realA, realB].filter((x): x is string => Boolean(x))

  const endsAt = now + prev.settings.timeLimitSec * 1000
  const nextRound = prev.round + 1
  const roundId = `m-${matchId}-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, rows: [], solvedAt: null, solveRank: null, roundScore: 0 }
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
        m.id === matchId ? { ...m, status: 'active', startedAt: now, endsAt } : m,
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

  // Mutate host secret vault ONLY after all transition guards pass!
  vault.secretPuzzle = puzzle
  vault.hostFullRows = {}
  vault.pendingTurnGuesses = {}
  vault.processedReqIds.clear()

  const realA = resolveSlotPlayerId(prev.players, target.playerAId)
  const realB = resolveSlotPlayerId(prev.players, target.playerBId)
  const contestants = [realA, realB].filter((x): x is string => Boolean(x))
  const endsAt = now + prev.settings.timeLimitSec * 1000
  const roundId = `m-${matchId}-re-${now}`

  const resetPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    resetPlayers[id] = contestants.includes(id)
      ? { ...p, rows: [], solvedAt: null, solveRank: null, roundScore: 0 }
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
          ? { ...m, status: 'active', winnerId: null, startedAt: now, endsAt }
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

  // Admin manual win overrides & clears any unrevealed pending turn guesses
  vault.pendingTurnGuesses = {}

  const nextBracket = completeTournamentMatch(prev.bracket, matchId, winnerSlotId)
  return buildRoundEndState(
    { ...prev, bracket: nextBracket },
    vault.secretPuzzle,
    vault.secretDuelPuzzles,
    nextBracket.championId ? 'finished' : 'round-result',
  )
}

export function startDuelCraftingTransition(
  prev: RoomState,
  vault: HostSecretVault,
): RoomState {
  // Lock exactly 2 connected non-seed players (prioritizing host if playing)
  const eligible = Object.values(prev.players)
    .filter((p) => p.role === 'player' && !p.isSeedSlot && p.connected)
    .sort((a, b) => {
      if (a.playerId === prev.hostId) return -1
      if (b.playerId === prev.hostId) return 1
      return 0
    })

  if (eligible.length < 2) return prev
  const lockedDuelPair = [eligible[0].playerId, eligible[1].playerId]

  vault.secretPuzzle = null
  vault.secretDuelPuzzles = {}
  vault.secretDuelCrafts = {}
  vault.hostFullRows = {}
  vault.pendingTurnGuesses = {}
  vault.processedReqIds.clear()

  const nextPlayers: Record<string, PlayerProgress> = {}
  for (const [id, p] of Object.entries(prev.players)) {
    nextPlayers[id] = {
      ...p,
      rows: [],
      solvedAt: null,
      solveRank: null,
      craftedReady: false,
    }
  }

  return {
    ...prev,
    phase: 'crafting',
    turn: 0,
    turnTargetIds: [],
    turnSubmittedIds: [],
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
    tokens: string[]
    mode: GameMode
    subject: SubjectId
    now?: number
  },
): RoomState {
  const { playerId, tokens, mode, subject } = params
  const now = params.now ?? Date.now()

  if (prev.phase !== 'crafting') return prev
  const player = prev.players[playerId]
  if (!player || player.role !== 'player' || !player.connected) return prev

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

  vault.secretDuelCrafts[playerId] = { tokens, mode, subject }
  const nextPlayers: Record<string, PlayerProgress> = {
    ...prev.players,
    [playerId]: { ...player, craftedReady: true },
  }

  const [idA, idB] = prev.activeParticipantIds
  const pA = nextPlayers[idA]
  const pB = nextPlayers[idB]
  const bothConnected = Boolean(pA?.connected && pB?.connected)
  const bothReady = Boolean(
    pA?.craftedReady &&
      pB?.craftedReady &&
      vault.secretDuelCrafts[idA] &&
      vault.secretDuelCrafts[idB],
  )

  if (bothConnected && bothReady) {
    const craftA = vault.secretDuelCrafts[idA]
    const craftB = vault.secretDuelCrafts[idB]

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
    vault.pendingTurnGuesses = {}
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
      publicPuzzle: null,
      revealedAnswer: null,
      duelPublicPuzzles: {
        [idA]: toPublicPuzzle(puzzleForA),
        [idB]: toPublicPuzzle(puzzleForB),
      },
      duelRevealedAnswers: {},
      activeParticipantIds: [idA, idB],
      roundStartedAt: now,
      endsAt: now + prev.settings.timeLimitSec * 1000,
      players: nextPlayers,
    }
  }

  return { ...prev, players: nextPlayers }
}
