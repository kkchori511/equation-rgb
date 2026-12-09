import { Play, Crown, RotateCcw } from 'lucide-react'
import { resolveSlotPlayerId } from '../multiplayer/useRoom'
import type { PlayerProgress, RoomState, TournamentBracket, TournamentMatch } from '../multiplayer/types'

interface BracketViewProps {
  bracket: TournamentBracket
  players: Record<string, PlayerProgress>
  isHost: boolean
  roomPhase?: RoomState['phase']
  roundOutcome?: RoomState['roundOutcome']
  onAssignSlot?: (seedSlotId: string, realPlayerId: string | null) => void
  onStartMatch?: (matchId: string) => void
  onForceWinner?: (matchId: string, winnerSlotId: string) => void
  onRematch?: (matchId: string) => void
}

function roundLabel(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - 1 - round
  if (fromEnd === 0) return '결승'
  if (fromEnd === 1) return '4강'
  if (fromEnd === 2) return '8강'
  if (fromEnd === 3) return '16강'
  return `${round + 1}라운드`
}

export function BracketView({
  bracket,
  players,
  isHost,
  roomPhase,
  roundOutcome,
  onAssignSlot,
  onStartMatch,
  onForceWinner,
  onRematch,
}: BracketViewProps) {
  const rounds = Array.from({ length: bracket.totalRounds }, (_, r) =>
    bracket.matches.filter((m) => m.round === r),
  )

  const joinedRealPlayers = Object.values(players).filter(
    (p) => p.role === 'player' && !p.isSeedSlot,
  )
  const seedSlots = Object.values(players).filter((p) => p.isSeedSlot)

  const getSlotDisplay = (slotId: string | null) => {
    if (!slotId) return '부전승 / 대기'
    const slot = players[slotId]
    if (!slot) return slotId
    const assigned = slot.assignedPlayerId ? players[slot.assignedPlayerId] : null
    if (assigned) {
      return `${slot.name} (${assigned.name}${assigned.connected ? '' : ', 오프라인'})`
    }
    return slot.team ? `${slot.team} ${slot.name}` : slot.name
  }

  const hasActiveMatch = Boolean(bracket.activeMatchId)

  return (
    <div className="bracket-wrap">
      {bracket.championId && (
        <div className="champion-banner">
          <img src="./assets/trophy-glow.svg" alt="" className="champion-trophy-img" />
          <div>
            <span className="champion-tag">토너먼트 최종 우승</span>
            <strong>{getSlotDisplay(bracket.championId)} 우승!</strong>
          </div>
        </div>
      )}

      {/* Host tournament real-player slot assignment panel — stays fixed outside horizontal bracket scroll */}
      {isHost && seedSlots.length > 0 && onAssignSlot && (
        <div className="slot-assign-panel">
          <div className="slot-assign-head">
            <div className="slot-assign-title-row">
              <strong>대진표 참가자 배정</strong>
              <span className="panel-badge blue">입장한 학생 {joinedRealPlayers.length}명</span>
            </div>
            <span>등록된 반이나 이름이 일치하면 자동으로 배정되며, 아래에서 직접 바꿀 수도 있습니다.</span>
          </div>
          <div className="slot-assign-grid">
            {seedSlots.map((slot) => (
              <label key={slot.playerId} className="slot-assign-item">
                <span className="slot-assign-label">{slot.name}</span>
                <select
                  className="text-input slot-assign-select"
                  disabled={roomPhase === 'playing'}
                  value={slot.assignedPlayerId ?? ''}
                  onChange={(e) => onAssignSlot(slot.playerId, e.target.value || null)}
                >
                  <option value="">미배정 (교사 수동 판정)</option>
                  {joinedRealPlayers.map((rp) => (
                    <option key={rp.playerId} value={rp.playerId}>
                      {rp.team ? `[${rp.team}] ` : ''}
                      {rp.name} {rp.connected ? '●' : '(오프라인)'}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="bracket-scroll">
        <div className="bracket-columns">
        {rounds.map((matches, rIdx) => (
          <div key={rIdx} className="bracket-col">
            <div className="bracket-col-title">{roundLabel(rIdx, bracket.totalRounds)}</div>
            <div className="bracket-col-list">
              {matches.map((m: TournamentMatch) => {
                const realA = resolveSlotPlayerId(players, m.playerAId)
                const realB = resolveSlotPlayerId(players, m.playerBId)
                const isLive = bracket.activeMatchId === m.id

                return (
                  <div
                    key={m.id}
                    className={`bracket-match status-${m.status} ${isLive ? 'is-live' : ''}`}
                  >
                    <div className="bracket-match-head">
                      <span className="match-badge">
                        {m.status === 'active'
                          ? roomPhase === 'round-result'
                            ? roundOutcome === 'draw'
                              ? '무승부, 재대결 필요'
                              : roundOutcome === 'manual-end'
                                ? '라운드 마감, 판정 대기'
                                : '시간 만료, 판정 대기'
                            : '경기 중'
                          : m.isBye
                            ? '부전승'
                            : m.status === 'done'
                              ? '완료'
                              : m.status === 'ready'
                                ? '출전 가능'
                                : '대기'}
                      </span>
                      <div className="match-head-actions">
                        {isHost && m.status === 'ready' && onStartMatch && (
                          <button
                            type="button"
                            className="match-start-btn"
                            disabled={hasActiveMatch}
                            onClick={() => onStartMatch(m.id)}
                          >
                            <Play size={13} /> 경기 시작
                          </button>
                        )}
                        {isHost && m.status === 'active' && onRematch && (
                          <button
                            type="button"
                            className="force-win-btn"
                            onClick={() => onRematch(m.id)}
                          >
                            <RotateCcw size={11} /> 재경기
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      className={`bracket-slot ${m.winnerId && m.winnerId === m.playerAId ? 'winner' : ''}`}
                    >
                      <span>
                        {getSlotDisplay(m.playerAId)}
                        {realA && realA !== m.playerAId ? ' ✓' : ''}
                      </span>
                      {m.winnerId === m.playerAId && <Crown size={14} />}
                      {isHost && m.status === 'active' && m.playerAId && onForceWinner && (
                        <button
                          type="button"
                          className="force-win-btn"
                          onClick={() => onForceWinner(m.id, m.playerAId!)}
                        >
                          승리 확정
                        </button>
                      )}
                    </div>

                    <div
                      className={`bracket-slot ${m.winnerId && m.winnerId === m.playerBId ? 'winner' : ''}`}
                    >
                      <span>
                        {m.isBye && !m.playerBId ? '부전승' : getSlotDisplay(m.playerBId)}
                        {realB && realB !== m.playerBId ? ' ✓' : ''}
                      </span>
                      {m.winnerId === m.playerBId && <Crown size={14} />}
                      {isHost && m.status === 'active' && m.playerBId && onForceWinner && (
                        <button
                          type="button"
                          className="force-win-btn"
                          onClick={() => onForceWinner(m.id, m.playerBId!)}
                        >
                          승리 확정
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        </div>
      </div>
    </div>
  )
}
