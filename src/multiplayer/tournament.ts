import type { PlayerProgress, TournamentBracket, TournamentMatch } from './types'

export interface BracketParticipant {
  id: string
  name: string
  team?: string
}

/**
 * Create a clean single-elimination tournament bracket for N >= 2 participants.
 * Automatically pads to next power of 2 with BYEs placed so no two BYEs face each other,
 * and auto-advances BYE winners into round 1 immediately.
 */
export function generateTournamentBracket(participants: readonly BracketParticipant[]): TournamentBracket {
  const n = participants.length
  if (n < 2) {
    return {
      totalRounds: 1,
      matches: [],
      activeMatchId: null,
      championId: n === 1 ? participants[0].id : null,
    }
  }

  let size = 2
  while (size < n) size *= 2
  const totalRounds = Math.round(Math.log2(size))
  const byeCount = size - n

  // Standard seeding positions: interleave BYEs with top seeds so no match has two BYEs
  const slots: (string | null)[] = new Array<string | null>(size).fill(null)
  const firstRoundMatches = size / 2

  // Put first `byeCount` players against BYEs, remaining players fill remaining slots
  let pIdx = 0
  for (let m = 0; m < firstRoundMatches; m++) {
    if (m < byeCount) {
      slots[m * 2] = participants[pIdx++].id
      slots[m * 2 + 1] = null
    } else {
      slots[m * 2] = participants[pIdx++]?.id ?? null
      slots[m * 2 + 1] = participants[pIdx++]?.id ?? null
    }
  }

  const matches: TournamentMatch[] = []
  for (let r = 0; r < totalRounds; r++) {
    const count = size / 2 ** (r + 1)
    for (let i = 0; i < count; i++) {
      const id = `r${r}-m${i}`
      if (r === 0) {
        const a = slots[i * 2]
        const b = slots[i * 2 + 1]
        const isBye = (a !== null && b === null) || (a === null && b !== null)
        const winnerId = isBye ? (a ?? b) : null
        matches.push({
          id,
          round: r,
          index: i,
          playerAId: a,
          playerBId: b,
          winnerId,
          status: isBye ? 'done' : a && b ? 'ready' : 'pending',
          isBye,
        })
      } else {
        matches.push({
          id,
          round: r,
          index: i,
          playerAId: null,
          playerBId: null,
          winnerId: null,
          status: 'pending',
        })
      }
    }
  }

  const bracket: TournamentBracket = {
    totalRounds,
    matches,
    activeMatchId: null,
    championId: null,
  }

  // Propagate initial BYE winners into round 1
  return propagateBracket(bracket)
}

export function propagateBracket(bracket: TournamentBracket): TournamentBracket {
  const matches = bracket.matches.map((m) => ({ ...m }))
  const byKey = new Map<string, TournamentMatch>()
  for (const m of matches) {
    byKey.set(`${m.round}:${m.index}`, m)
  }

  for (let r = 0; r < bracket.totalRounds - 1; r++) {
    const roundMatches = matches.filter((m) => m.round === r)
    for (const m of roundMatches) {
      if (m.status === 'done' && m.winnerId) {
        const next = byKey.get(`${r + 1}:${Math.floor(m.index / 2)}`)
        if (!next) continue
        if (m.index % 2 === 0) {
          next.playerAId = m.winnerId
        } else {
          next.playerBId = m.winnerId
        }
        if (next.status === 'pending' && next.playerAId && next.playerBId) {
          next.status = 'ready'
        }
      }
    }
  }

  const finalMatch = byKey.get(`${bracket.totalRounds - 1}:0`)
  const championId = finalMatch?.status === 'done' ? finalMatch.winnerId : null

  return {
    ...bracket,
    matches,
    championId,
  }
}

export function completeTournamentMatch(
  bracket: TournamentBracket,
  matchId: string,
  winnerId: string,
): TournamentBracket {
  const updated: TournamentBracket = {
    ...bracket,
    activeMatchId: bracket.activeMatchId === matchId ? null : bracket.activeMatchId,
    matches: bracket.matches.map((m) =>
      m.id === matchId ? { ...m, status: 'done' as const, winnerId } : m,
    ),
  }
  return propagateBracket(updated)
}

/**
 * Sequential N-player ranking score for 1 vs N mode:
 * Awards N*100 for 1st, (N-1)*100 for 2nd, ..., 100 for Nth place (unsolved = 0).
 */
export function calculateSequentialRankScore(rank: number, totalParticipants: number): number {
  const n = Math.max(1, totalParticipants)
  return Math.max(1, n - rank + 1) * 100
}

/**
 * Legacy classroom speed+accuracy helper kept for compatibility.
 */
export function calculateClassroomScore(params: {
  rank: number
  elapsedMs: number
  timeLimitSec: number
  attempts: number
}): number {
  const base = 1000
  const rankBonus =
    params.rank === 1
      ? 500
      : params.rank === 2
        ? 350
        : params.rank === 3
          ? 250
          : params.rank === 4
            ? 150
            : 50

  const limitMs = Math.max(1000, (params.timeLimitSec || 120) * 1000)
  const remainRatio = Math.max(0, Math.min(1, 1 - params.elapsedMs / limitMs))
  const speedBonus = Math.round(remainRatio * 300)
  const efficiencyBonus = Math.max(0, 200 - Math.max(0, params.attempts - 1) * 30)

  return base + rankBonus + speedBonus + efficiencyBonus
}

export interface ClassStanding {
  team: string
  totalScore: number
  avgScore: number
  memberCount: number
  solvedCount: number
}

export function aggregateClassStandings(players: readonly PlayerProgress[]): ClassStanding[] {
  const groups = new Map<string, PlayerProgress[]>()
  for (const p of players) {
    if (p.role !== 'player') continue
    const key = p.team.trim() || '개인'
    const list = groups.get(key) ?? []
    list.push(p)
    groups.set(key, list)
  }

  const standings: ClassStanding[] = []
  for (const [team, members] of groups) {
    const totalScore = members.reduce((acc, m) => acc + m.totalScore, 0)
    const solvedCount = members.filter((m) => m.solvedAt !== null).length
    standings.push({
      team,
      totalScore,
      avgScore: members.length > 0 ? Math.round(totalScore / members.length) : 0,
      memberCount: members.length,
      solvedCount,
    })
  }

  standings.sort((a, b) => b.totalScore - a.totalScore || b.avgScore - a.avgScore)
  return standings
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}
