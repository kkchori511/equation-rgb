import type {
  PlayerProgress,
  PublicGuessRow,
  RoomState,
  TournamentBracket,
  TournamentMatch,
} from './types'

/**
 * Recursively strip `undefined` properties before writing to Firebase Realtime Database,
 * which rejects payloads containing `undefined` anywhere in the object tree.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v)
      }
    }
    return out as T
  }
  return value
}

function normalizeStringIdList(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Object.values(raw as Record<string, unknown>)
      : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

/**
 * Re-hydrate a RoomState read back from Firebase Realtime Database.
 * Firebase RTDB omits empty arrays ([]), empty objects ({}), and null values on readback;
 * this guarantees every array/map/nullable field matches the RoomState TypeScript contract.
 */
export function normalizeRoomState(raw: Partial<RoomState>): RoomState {
  const players: Record<string, PlayerProgress> = {}
  const rawPlayers = raw.players ?? {}
  for (const [id, p] of Object.entries(rawPlayers)) {
    if (!p) continue
    const rawRows = Array.isArray(p.rows)
      ? p.rows
      : p.rows && typeof p.rows === 'object'
        ? (Object.values(p.rows) as PublicGuessRow[])
        : []
    players[id] = {
      playerId: p.playerId ?? id,
      name: p.name ?? '참가자',
      team: p.team ?? '',
      role: p.role ?? 'player',
      connected: p.connected ?? true,
      ...(p.left ? { left: true } : {}),
      isSeedSlot: p.isSeedSlot,
      assignedPlayerId: p.assignedPlayerId ?? null,
      totalScore: p.totalScore ?? 0,
      roundScore: p.roundScore ?? 0,
      rows: rawRows.map((r) => ({
        ...(typeof r.reqId === 'string' ? { reqId: r.reqId } : {}),
        ...(typeof r.turn === 'number' && Number.isInteger(r.turn) ? { turn: r.turn } : {}),
        ...(Array.isArray(r.tokens) ? { tokens: r.tokens } : {}),
        signals: Array.isArray(r.signals) ? r.signals : [],
        submittedAt: r.submittedAt ?? 0,
      })),
      solvedAt: p.solvedAt ?? null,
      solvedTurn: p.solvedTurn ?? null,
      solveRank: p.solveRank ?? null,
      craftedReady: p.craftedReady,
    }
  }

  let bracket: TournamentBracket | null = null
  if (raw.bracket) {
    const rawMatches: TournamentMatch[] = Array.isArray(raw.bracket.matches)
      ? raw.bracket.matches
      : raw.bracket.matches && typeof raw.bracket.matches === 'object'
        ? (Object.values(raw.bracket.matches) as TournamentMatch[])
        : []
    bracket = {
      totalRounds: raw.bracket.totalRounds ?? 1,
      activeMatchId: raw.bracket.activeMatchId ?? null,
      championId: raw.bracket.championId ?? null,
      matches: rawMatches.map((m) => ({
        ...m,
        playerAId: m.playerAId ?? null,
        playerBId: m.playerBId ?? null,
        winnerId: m.winnerId ?? null,
      })),
    }
  }

  const activeParticipantIds = normalizeStringIdList(raw.activeParticipantIds)
  const turnTargetIds = normalizeStringIdList(raw.turnTargetIds)
  const turnSubmittedIds = normalizeStringIdList(raw.turnSubmittedIds)
  const roundWinnerIds = normalizeStringIdList(raw.roundWinnerIds)
  const phase = raw.phase ?? 'lobby'
  const turn =
    typeof raw.turn === 'number' && Number.isInteger(raw.turn) && raw.turn >= 0
      ? raw.turn
      : phase === 'playing'
        ? 1
        : 0

  const revealedAnswer = raw.revealedAnswer
    ? {
        tokens: Array.isArray(raw.revealedAnswer.tokens) ? raw.revealedAnswer.tokens : [],
        explanation: raw.revealedAnswer.explanation,
      }
    : null

  return {
    roomCode: raw.roomCode ?? '',
    format: raw.format ?? 'classroom',
    hostId: raw.hostId ?? '',
    version: raw.version ?? 0,
    protocolVersion: raw.protocolVersion ?? 3,
    phase,
    round: raw.round ?? 0,
    roundId: raw.roundId ?? 'lobby',
    turn,
    turnTargetIds,
    turnSubmittedIds,
    roundParticipantCount: raw.roundParticipantCount ?? 0,
    consecutiveEmptyTurns: raw.consecutiveEmptyTurns ?? 0,
    lastTurnClosedByTimeout: Boolean(raw.lastTurnClosedByTimeout),
    roundOutcome: raw.roundOutcome ?? null,
    roundWinnerIds,
    settings: raw.settings ?? {
      mode: 'classic',
      subject: 'all',
      timeLimitSec: 120,
      totalRounds: 5,
    },
    publicPuzzle: raw.publicPuzzle ?? null,
    revealedAnswer,
    roundStartedAt: raw.roundStartedAt ?? null,
    endsAt: raw.endsAt ?? null,
    activeParticipantIds,
    broadcasterRevealTokens: Boolean(raw.broadcasterRevealTokens),
    players,
    bracket,
    duelPublicPuzzles: raw.duelPublicPuzzles ?? {},
    duelRevealedAnswers: raw.duelRevealedAnswers ?? {},
    updatedAt: raw.updatedAt ?? Date.now(),
  }
}
