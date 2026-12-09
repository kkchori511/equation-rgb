import type { GameMode, SignalColor, SubjectId } from '../engine/types'

export type MultiFormat = 'classroom' | 'tournament' | 'group' | 'duel1v1'

export type RoomRole = 'host' | 'player' | 'broadcaster'

export type JoinStatus = 'idle' | 'joining' | 'joined' | 'not-found' | 'error'

/**
 * Sanitized puzzle metadata broadcast to clients during an active round.
 * NEVER includes answer tokens during `playing`!
 */
export interface PublicPuzzle {
  id: string
  mode: GameMode
  subject: SubjectId
  unit?: string
  title?: string
  tokenLength: number
  given?: string
  hint?: string
}

/** Revealed only after a round ends (`round-result` or `finished`). */
export interface RevealedAnswer {
  tokens: string[]
  explanation?: string
}

export interface PublicGuessRow {
  /** Authoritative request ID linking a scored row back to the player's own submitted tokens */
  reqId?: string
  /** Simultaneous turn number in which this row was submitted */
  turn?: number
  /** Only populated when broadcasterRevealTokens is true OR after round ends */
  tokens?: string[]
  signals: SignalColor[]
  submittedAt: number
}

export interface PlayerProgress {
  playerId: string
  name: string
  team: string
  role: RoomRole
  connected: boolean
  /** True when the player explicitly clicked Leave Room */
  left?: boolean
  /** True for virtual tournament seed slots created by host before assigning a real player */
  isSeedSlot?: boolean
  /** When a real joined player is assigned to this tournament seed slot */
  assignedPlayerId?: string | null
  totalScore: number
  roundScore: number
  rows: PublicGuessRow[]
  solvedAt: number | null
  /** Simultaneous turn number on which the player solved the puzzle */
  solvedTurn?: number | null
  solveRank: number | null
  craftedReady?: boolean
}

export interface TournamentMatch {
  id: string
  round: number
  index: number
  playerAId: string | null
  playerBId: string | null
  winnerId: string | null
  status: 'pending' | 'ready' | 'active' | 'done'
  isBye?: boolean
  startedAt?: number
  endsAt?: number
}

export interface TournamentBracket {
  totalRounds: number
  matches: TournamentMatch[]
  activeMatchId: string | null
  championId: string | null
}

export interface RoomSettings {
  mode: GameMode
  subject: SubjectId
  /** Per-turn waiting time limit in seconds: 60 (1분), 120 (2분), 180 (3분), or 0 (무제한) */
  timeLimitSec: number
  totalRounds: number
  /** Fixed token count for fair 1:1 custom duel (9 for classic, subject-specific for highschool) */
  duelTokenLength?: number
}

export type RoundOutcome = 'win' | 'draw' | 'timeout' | 'manual-end'

export interface RoomState {
  roomCode: string
  format: MultiFormat
  hostId: string
  /** Strictly increasing host state version to prevent stale/out-of-order overwrites */
  version: number
  phase: 'lobby' | 'crafting' | 'playing' | 'round-result' | 'finished'
  round: number
  roundId: string
  /** Room state protocol version (3 = immediate own signal + strict turn lock + per-turn timer + draw rematch) */
  protocolVersion?: number
  /** Current simultaneous turn number within the active round (starts at 1 while playing, 0 otherwise) */
  turn: number
  /** Snapshot of unsolved participant IDs expected to submit in the current turn */
  turnTargetIds: string[]
  /** Active unsolved player IDs who have already submitted for the current turn */
  turnSubmittedIds: string[]
  /** Locked participant count for 1 vs N sequential scoring so late joiners never invert rank scores */
  roundParticipantCount?: number
  /** Count of consecutive timed-out turns with 0 submissions */
  consecutiveEmptyTurns?: number
  /** True when the immediately preceding turn advanced because the per-turn timer expired */
  lastTurnClosedByTimeout?: boolean
  /** Outcome metadata set when a round ends */
  roundOutcome?: RoundOutcome | null
  /** Winner ID (for 'win') or tied player IDs (for 'draw' needing rematch) */
  roundWinnerIds?: string[]
  settings: RoomSettings
  /** Sanitized puzzle info (no secret answer tokens) */
  publicPuzzle: PublicPuzzle | null
  /** Populated ONLY on `round-result` / `finished` */
  revealedAnswer: RevealedAnswer | null
  roundStartedAt: number | null
  /** Authoritative deadline timestamp (ms) for the CURRENT TURN; null when timeLimitSec === 0 (무제한) */
  endsAt: number | null
  /** Player IDs participating in this active round (for tournament: the 2 active contestants) */
  activeParticipantIds: string[]
  broadcasterRevealTokens: boolean
  players: Record<string, PlayerProgress>
  bracket: TournamentBracket | null
  /** 1:1 duel: per-player sanitized puzzle metadata (no secret answers!) */
  duelPublicPuzzles: Record<string, PublicPuzzle>
  /** 1:1 duel: revealed answers after round ends */
  duelRevealedAnswers: Record<string, RevealedAnswer>
  updatedAt: number
}
