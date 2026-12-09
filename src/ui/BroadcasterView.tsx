import { useEffect, useMemo, useState } from 'react'
import { Trophy, Timer, Users, Radio, Award, LayoutGrid, Rows3 } from 'lucide-react'
import { aggregateClassStandings } from '../multiplayer/tournament'
import { getWaitingTurnTargets } from '../multiplayer/turnEngine'
import { resolveSlotPlayerId } from '../multiplayer/useRoom'
import type { PlayerProgress, RoomState } from '../multiplayer/types'
import { SignalTile } from './SignalTile'
import { MathEquation } from './MathToken'
import { BracketView } from './BracketView'
import { VictoryFireworks } from './VictoryFireworks'

interface BroadcasterViewProps {
  room: RoomState
  isHost: boolean
  clockOffsetMs?: number
  onToggleReveal?: () => void
  onStartNextRound?: () => void
  onForceRevealTurn?: () => void
  onEndRound?: () => void
  onAssignSlot?: (seedSlotId: string, realPlayerId: string | null) => void
  onStartMatch?: (matchId: string) => void
  onForceWinner?: (matchId: string, winnerSlotId: string) => void
  onRematch?: (matchId: string) => void
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function BroadcasterView({
  room,
  isHost,
  clockOffsetMs = 0,
  onStartNextRound,
  onForceRevealTurn,
  onEndRound,
  onAssignSlot,
  onStartMatch,
  onForceWinner,
  onRematch,
}: BroadcasterViewProps) {
  const [now, setNow] = useState(() => Date.now())
  const [summaryMode, setSummaryMode] = useState(true)
  const [dismissedVictoryKey, setDismissedVictoryKey] = useState<string | null>(null)

  useEffect(() => {
    setNow(Date.now())
    if (room.phase !== 'playing') return
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [room.phase, room.endsAt])

  const remainingSec = useMemo(() => {
    if (room.settings.timeLimitSec <= 0) return null
    if (!room.endsAt || room.phase !== 'playing') return room.settings.timeLimitSec
    return Math.max(0, Math.ceil((room.endsAt - (now + clockOffsetMs)) / 1000))
  }, [clockOffsetMs, now, room.endsAt, room.phase, room.settings.timeLimitSec])

  const playerList = useMemo(
    () =>
      Object.values(room.players)
        .filter((p) => p.role === 'player' && !p.isSeedSlot)
        .sort((a, b) => {
          if (a.solvedAt && b.solvedAt) return a.solvedAt - b.solvedAt
          if (a.solvedAt) return -1
          if (b.solvedAt) return 1
          return b.totalScore - a.totalScore || b.rows.length - a.rows.length
        }),
    [room.players],
  )

  const solvedCount = useMemo(
    () =>
      playerList.filter(
        (p) =>
          p.solvedAt !== null &&
          !(room.phase === 'playing' && p.solvedTurn === room.turn),
      ).length,
    [playerList, room.phase, room.turn],
  )

  const classStandings = useMemo(() => aggregateClassStandings(playerList), [playerList])

  const activeMatch = useMemo(() => {
    if (!room.bracket?.activeMatchId) return null
    return room.bracket.matches.find((m) => m.id === room.bracket?.activeMatchId) ?? null
  }, [room.bracket])

  const renderPlayerCard = (p: PlayerProgress, isArena = false, overrideLabel?: string) => {
    // Do NOT leak a player's solve status before the current simultaneous turn finishes!
    const hideCurrentTurnSolve = room.phase === 'playing' && p.solvedTurn === room.turn
    const showSolvedPublicly = Boolean(p.solvedAt && !hideCurrentTurnSolve)
    const medal =
      showSolvedPublicly && p.solveRank === 1
        ? '🥇'
        : showSolvedPublicly && p.solveRank === 2
          ? '🥈'
          : showSolvedPublicly && p.solveRank === 3
            ? '🥉'
            : null
    const roundEnded = room.phase === 'round-result' || room.phase === 'finished'
    // 1:1 duel & tournament spectators see completed-turn numbers/tokens; classroom & group hide tokens during play to prevent hints
    const allowSpectatorTokens =
      roundEnded || room.format === 'duel1v1' || room.format === 'tournament'
    const sliceCount = isArena || room.format === 'duel1v1' || !summaryMode ? 6 : 2
    const visibleRows = p.rows
      .filter((r) => !(room.phase === 'playing' && r.turn === room.turn))
      .slice(-sliceCount)
    const tokenLen =
      room.format === 'duel1v1'
        ? (room.duelPublicPuzzles[p.playerId]?.tokenLength ?? room.publicPuzzle?.tokenLength ?? 9)
        : (room.publicPuzzle?.tokenLength ?? 9)

    return (
      <div
        key={p.playerId}
        className={`bc-player-card ${showSolvedPublicly ? 'bc-solved' : ''} ${!p.connected && !p.isSeedSlot ? 'bc-offline' : ''} ${isArena ? 'bc-arena-card' : ''}`}
      >
        <div className="bc-player-head">
          <div className="bc-player-id">
            {p.team && <span className="bc-team-chip">{p.team}</span>}
            <strong>{overrideLabel ?? p.name}</strong>
            {!p.connected && !p.isSeedSlot && <span className="bc-off-tag">오프라인</span>}
          </div>
          <div className="bc-player-stats">
            {medal && <span className="bc-medal">{medal}</span>}
            {showSolvedPublicly ? (
              <span className="bc-solved-pill">{p.rows.length}회 만에 정답 (+{p.roundScore}점)</span>
            ) : room.phase === 'playing' && room.turnSubmittedIds.includes(p.playerId) ? (
              <span className="bc-submitted-pill">{room.turn}턴 제출 완료</span>
            ) : (
              <span className="bc-try-pill">{visibleRows.length}회 시도</span>
            )}
            <span className="bc-score-pill">{p.totalScore.toLocaleString()}점</span>
          </div>
        </div>

        <div className="bc-mini-grid" style={{ ['--cols' as string]: tokenLen }}>
          {visibleRows.length === 0 ? (
            <div className="bc-empty-wait">수식 추리 중…</div>
          ) : (
            visibleRows.map((r, rIdx) => (
              <div key={rIdx} className="bc-mini-row">
                {r.signals.map((sig, cIdx) => (
                  <SignalTile
                    key={cIdx}
                    index={cIdx}
                    token={r.tokens?.[cIdx]}
                    signal={sig}
                    compact
                    hiddenToken={!allowSpectatorTokens || !r.tokens}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    )
  }

  // Resolve active tournament contestants (real assigned player if assigned, else seed slot)
  const arenaPlayerA = activeMatch?.playerAId
    ? room.players[resolveSlotPlayerId(room.players, activeMatch.playerAId) ?? activeMatch.playerAId]
    : null
  const arenaPlayerB = activeMatch?.playerBId
    ? room.players[resolveSlotPlayerId(room.players, activeMatch.playerBId) ?? activeMatch.playerBId]
    : null
  const arenaLabelA = activeMatch?.playerAId
    ? `${room.players[activeMatch.playerAId]?.name ?? ''}${arenaPlayerA && arenaPlayerA.playerId !== activeMatch.playerAId ? ` (${arenaPlayerA.name})` : ''}`
    : ''
  const arenaLabelB = activeMatch?.playerBId
    ? `${room.players[activeMatch.playerBId]?.name ?? ''}${arenaPlayerB && arenaPlayerB.playerId !== activeMatch.playerBId ? ` (${arenaPlayerB.name})` : ''}`
    : ''

  // Compute celebration payload when a round/match/tournament finishes with a winner
  const victoryInfo = useMemo(() => {
    if (room.format === 'tournament' && room.bracket?.championId) {
      const champSlot = room.players[room.bracket.championId]
      const assigned = champSlot?.assignedPlayerId ? room.players[champSlot.assignedPlayerId] : null
      const champName = assigned ? `${champSlot.name} (${assigned.name})` : (champSlot?.name ?? '우승자')
      return {
        key: `champ-${room.roomCode}-${room.bracket.championId}`,
        badge: '토너먼트 우승',
        title: `${champName} 최종 우승!`,
        subtitle: '모든 토너먼트 경기를 제패하며 우승을 차지했습니다!',
        isGrandChampion: true,
      }
    }

    if (room.phase === 'round-result' || room.phase === 'finished') {
      if (room.roundOutcome !== 'win') return null
      if (room.format === 'tournament' && room.bracket) {
        if (room.bracket.activeMatchId) return null
        const winnerId = room.roundWinnerIds?.[0]
        const winPlayer = winnerId ? room.players[winnerId] : null
        const winSlot = winnerId
          ? Object.values(room.players).find(
              (p) => p.isSeedSlot && (p.playerId === winnerId || p.assignedPlayerId === winnerId),
            )
          : null
        const winName = winSlot
          ? winPlayer && winPlayer.playerId !== winSlot.playerId
            ? `${winSlot.name} (${winPlayer.name})`
            : winSlot.name
          : winPlayer?.name
        if (winName) {
          return {
            key: `tmatch-${room.roundId}-${winnerId}`,
            badge: '경기 승리',
            title: `${winName} 승리!`,
            subtitle: '다음 라운드에 진출합니다!',
            isGrandChampion: false,
          }
        }
      }

      if (room.phase === 'finished' && playerList.length > 0) {
        const top = [...playerList].sort((a, b) => b.totalScore - a.totalScore)[0]
        if (top && top.totalScore > 0) {
          return {
            key: `final-${room.roundId}-${top.playerId}`,
            badge: '최종 우승',
            title: `${top.team ? `[${top.team}] ` : ''}${top.name} 최종 우승!`,
            subtitle: `총 ${top.totalScore.toLocaleString()}점으로 1위를 차지했습니다!`,
            isGrandChampion: true,
          }
        }
      }

      const winnerId = room.roundWinnerIds?.[0]
      const firstSolver = (winnerId ? room.players[winnerId] : null) ?? playerList.find((p) => p.solveRank === 1)
      if (firstSolver) {
        return {
          key: `round-${room.roundId}-${firstSolver.playerId}`,
          badge: room.format === 'classroom' ? `${room.round}라운드 1위` : '라운드 승리',
          title: `${firstSolver.team ? `[${firstSolver.team}] ` : ''}${firstSolver.name} 승리!`,
          subtitle: `${firstSolver.rows.length}회 만에 정답 (+${firstSolver.roundScore.toLocaleString()}점)`,
          isGrandChampion: false,
        }
      }
    }
    return null
  }, [playerList, room.bracket, room.format, room.phase, room.players, room.roomCode, room.round, room.roundId, room.roundOutcome, room.roundWinnerIds])

  return (
    <div className="broadcaster-stage">
      {victoryInfo && dismissedVictoryKey !== victoryInfo.key && (
        <VictoryFireworks
          eventKey={victoryInfo.key}
          badge={victoryInfo.badge}
          title={victoryInfo.title}
          subtitle={victoryInfo.subtitle}
          isGrandChampion={victoryInfo.isGrandChampion}
          nonBlocking
          autoCloseMs={5500}
          onDismiss={() => setDismissedVictoryKey(victoryInfo.key)}
        />
      )}
      {/* Large high-visibility projector header */}
      <div className="bc-header">
        <div className="bc-live-badge">
          <Radio size={18} className="pulse-dot" />
          <div className="bc-code-hero">
            <span>방 코드</span>
            <strong>{room.roomCode}</strong>
          </div>
        </div>

        <div className="bc-meta-center">
          <span className="bc-round-chip">
            {room.format === 'classroom'
              ? `${room.round} / ${room.settings.totalRounds}라운드`
              : room.format === 'tournament'
                ? '반 대항 토너먼트'
                : room.format === 'duel1v1'
                  ? '1:1 출제 대결'
                  : '친구, 조별방'}
          </span>
          {room.publicPuzzle?.unit && (
            <span className="bc-unit-chip">
              {room.publicPuzzle.unit} ({room.publicPuzzle.tokenLength}칸)
            </span>
          )}
          {room.format !== 'tournament' && (
            <span className="bc-solved-counter">
              {playerList.length}명 중 {solvedCount}명 정답
            </span>
          )}
          {room.phase === 'playing' && (() => {
            const waitingUnsolved = getWaitingTurnTargets(room)
            const submittedCount = waitingUnsolved.filter((p) =>
              room.turnSubmittedIds.includes(p.playerId),
            ).length
            return (
              <span className="bc-turn-counter">
                {room.turn}회차 제출 {submittedCount}/{waitingUnsolved.length}명
              </span>
            )
          })()}
          <span
            className={`bc-timer-chip bc-timer-lg ${remainingSec !== null && remainingSec <= 15 && room.phase === 'playing' ? 'urgent' : ''}`}
          >
            <Timer size={18} /> {remainingSec === null ? '무제한' : formatClock(remainingSec)}
          </span>
        </div>

        <div className="bc-controls">
          {room.format !== 'tournament' && room.format !== 'duel1v1' && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setSummaryMode((v) => !v)}
            >
              {summaryMode ? <Rows3 size={15} /> : <LayoutGrid size={15} />}
              {summaryMode ? '상세 이력' : '요약 보기'}
            </button>
          )}
          {isHost && room.phase === 'playing' && onForceRevealTurn && (
            <button type="button" className="btn-primary btn-sm" onClick={onForceRevealTurn}>
              현재 턴 마감
            </button>
          )}
          {isHost && room.phase === 'playing' && onEndRound && (
            <button type="button" className="btn-warn btn-sm" onClick={onEndRound}>
              라운드 마감
            </button>
          )}
          {isHost &&
            (room.phase === 'lobby' || room.phase === 'round-result' || room.phase === 'finished') &&
            room.format !== 'tournament' &&
            room.format !== 'classroom' &&
            onStartNextRound && (
              <button type="button" className="btn-primary btn-sm" onClick={onStartNextRound}>
                {room.round === 0
                  ? '1라운드 시작'
                  : room.phase === 'finished'
                    ? '새 라운드 계속'
                    : '다음 라운드 출제'}
              </button>
            )}
        </div>
      </div>

      {/* Per-turn timeout rollover notice on broadcaster screen (P2-1) */}
      {room.phase === 'playing' && room.lastTurnClosedByTimeout && (
        <div className="status-banner" role="status">
          이전 턴 시간이 종료되어 <strong>{room.turn}턴</strong>이 시작되었습니다.
        </div>
      )}

      {/* Round Result / Answer Reveal Banner — supports single shared answer AND 1:1 dual answers */}
      {(room.phase === 'round-result' || room.phase === 'finished') &&
        (room.revealedAnswer ||
          (room.format === 'duel1v1' && Object.keys(room.duelRevealedAnswers).length > 0)) && (
          <div className={`bc-reveal-banner ${room.roundOutcome === 'draw' ? 'bc-reveal-draw' : ''}`}>
            <div className="bc-reveal-label">
              <Award size={20} />{' '}
              {room.roundOutcome === 'draw'
                ? '동시 정답 무승부 — 정답 수식 공개'
                : '정답 수식 공개'}
            </div>
            {room.revealedAnswer ? (
              <>
                <div className="bc-reveal-scroll">
                  <div
                    className={`bc-reveal-tiles ${room.revealedAnswer.tokens.length >= 11 ? 'signal-grid-dense' : ''}`}
                    style={{ ['--cols' as string]: room.revealedAnswer.tokens.length }}
                  >
                    {room.revealedAnswer.tokens.map((tok, i) => (
                      <SignalTile key={i} index={i} token={tok} signal="green" />
                    ))}
                  </div>
                </div>
                <div className="bc-reveal-text">
                  <MathEquation tokens={room.revealedAnswer.tokens} />
                </div>
                {room.revealedAnswer.explanation && (
                  <p className="bc-reveal-explain">{room.revealedAnswer.explanation}</p>
                )}
              </>
            ) : (
              Object.entries(room.duelRevealedAnswers).map(([pid, ans]) => (
                <div key={pid} style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>
                    {room.players[pid]?.name ?? pid} 문제 정답
                  </strong>
                  <div className="bc-reveal-scroll">
                    <div
                      className={`bc-reveal-tiles ${ans.tokens.length >= 11 ? 'signal-grid-dense' : ''}`}
                      style={{ ['--cols' as string]: ans.tokens.length }}
                    >
                      {ans.tokens.map((tok, i) => (
                        <SignalTile key={i} index={i} token={tok} signal="green" />
                      ))}
                    </div>
                  </div>
                  <div className="bc-reveal-text">
                    <MathEquation tokens={ans.tokens} />
                  </div>
                </div>
              ))
            )}
          </div>
        )}

      {/* Tournament Arena + Bracket */}
      {room.format === 'tournament' && room.bracket ? (
        <div className="bc-tournament-layout">
          {room.phase === 'round-result' && room.bracket.activeMatchId && (
            <div className="status-banner" role="status">
              {room.roundOutcome === 'draw' ? (
                <>
                  같은 턴에 동시 정답으로 <strong>무승부</strong>입니다! 대진표에서{' '}
                  <strong>재경기</strong>를 시작해 승부를 가려 주세요.
                </>
              ) : room.roundOutcome === 'manual-end' ? (
                <>
                  방장이 라운드를 마감했습니다. 대진표에서 <strong>승리 확정</strong> 또는{' '}
                  <strong>재경기</strong>를 선택해 주세요.
                </>
              ) : (
                <>
                  시간 만료로 정답자 없이 종료되었습니다. 대진표에서 <strong>승리 확정</strong> 또는{' '}
                  <strong>재경기</strong>를 선택해 주세요.
                </>
              )}
            </div>
          )}
          {activeMatch && arenaPlayerA && arenaPlayerB && (
            <div className="bc-arena">
              {renderPlayerCard(arenaPlayerA, true, arenaLabelA)}
              <div className="bc-vs-badge">VS</div>
              {renderPlayerCard(arenaPlayerB, true, arenaLabelB)}
            </div>
          )}

          <BracketView
            bracket={room.bracket}
            players={room.players}
            isHost={isHost}
            roomPhase={room.phase}
            roundOutcome={room.roundOutcome}
            onAssignSlot={onAssignSlot}
            onStartMatch={onStartMatch}
            onForceWinner={onForceWinner}
            onRematch={onRematch}
          />
        </div>
      ) : (
        /* Classroom / Group / Duel Live Grid + Leaderboards */
        <div className="bc-classroom-layout">
          <div className={`bc-boards-grid ${summaryMode ? 'bc-summary-grid' : ''}`}>
            {playerList.length === 0 ? (
              <div className="bc-waiting-card">
                <Users size={36} />
                <h3>학생들의 입장을 기다리고 있습니다</h3>
                <p>
                  학생 화면에서 <strong>방 코드 {room.roomCode}</strong>를 입력해 입장하세요.
                </p>
              </div>
            ) : (
              playerList.map((p) => renderPlayerCard(p))
            )}
          </div>

          <aside className="bc-sidebar">
            {classStandings.length > 0 && (
              <div className="bc-rank-card">
                <h3>
                  <Trophy size={18} /> 반별 누적 순위
                </h3>
                <ol className="bc-rank-list">
                  {classStandings.map((st, idx) => (
                    <li key={st.team} className="bc-rank-item">
                      <span className="rank-pos">{idx + 1}</span>
                      <div className="rank-info">
                        <strong>{st.team}</strong>
                        <span>
                          {st.memberCount}명, 평균 {st.avgScore.toLocaleString()}점
                        </span>
                      </div>
                      <strong className="rank-pts">{st.totalScore.toLocaleString()}점</strong>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="bc-rank-card">
              <h3>
                <Award size={18} /> 개인 순위
              </h3>
              <ol className="bc-rank-list">
                {playerList.slice(0, 12).map((p, idx) => (
                  <li key={p.playerId} className="bc-rank-item">
                    <span className="rank-pos">{idx + 1}</span>
                    <div className="rank-info">
                      <strong>
                        {p.team ? `[${p.team}] ` : ''}
                        {p.name}
                      </strong>
                      <span>
                        {p.solvedAt ? `${p.rows.length}회 정답` : `${p.rows.length}회 진행중`}
                      </span>
                    </div>
                    <strong className="rank-pts">{p.totalScore.toLocaleString()}</strong>
                  </li>
                ))}
              </ol>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
