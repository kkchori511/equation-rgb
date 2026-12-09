import { useEffect, useState } from 'react'
import { Trophy, Cloud, HardDrive } from 'lucide-react'
import {
  formatElapsedPrecision,
  subscribeLeaderboard,
  type LeaderboardMode,
  type LeaderboardSnapshot,
} from '../net/leaderboard'

interface LeaderboardPanelProps {
  mode: LeaderboardMode
  highlightId?: string | null
  refreshKey?: number
  /** When a run fell back to local storage, show local source directly so the user sees their saved record (P2-1) */
  forceLocal?: boolean
}

function formatShortDate(ts: number): string {
  if (!ts) return '-'
  const d = new Date(ts)
  const m = d.getMonth() + 1
  const day = d.getDate()
  return `${m}/${day}`
}

export function LeaderboardPanel({
  mode,
  highlightId = null,
  refreshKey = 0,
  forceLocal = false,
}: LeaderboardPanelProps) {
  const [snap, setSnap] = useState<LeaderboardSnapshot>({
    entries: [],
    source: forceLocal ? 'local' : 'firebase',
    loading: !forceLocal,
  })

  useEffect(() => {
    return subscribeLeaderboard(mode, setSnap, { forceLocal })
  }, [mode, refreshKey, forceLocal])

  return (
    <div className="leaderboard-panel">
      <div className="leaderboard-head">
        <span className="leaderboard-title">
          <Trophy size={15} color="#b58027" />
          {mode === 'challenge10m' ? '10분 챌린지 TOP 10' : '3문제 타임어택 TOP 10'}
        </span>
        {!snap.loading && (
          <span className={`leaderboard-source ${snap.source}`}>
            {snap.source === 'firebase' ? (
              <>
                <Cloud size={12} /> 전체 순위표
              </>
            ) : (
              <>
                <HardDrive size={12} /> 이 기기 기록
              </>
            )}
          </span>
        )}
      </div>

      {snap.loading ? (
        <p className="leaderboard-empty">순위표를 불러오는 중입니다...</p>
      ) : snap.entries.length === 0 ? (
        <p className="leaderboard-empty">
          아직 등록된 기록이 없습니다. 첫 번째 기록의 주인공이 되어 보세요!
        </p>
      ) : (
        <ol className="leaderboard-list">
          {snap.entries.map((entry, idx) => {
            const rank = idx + 1
            const isHighlighted = Boolean(highlightId && entry.id === highlightId)
            return (
              <li
                key={entry.id}
                className={`leaderboard-row ${rank <= 3 ? `rank-${rank}` : ''} ${
                  isHighlighted ? 'highlighted' : ''
                }`}
              >
                <span className="lb-rank">{rank}</span>
                <span className="lb-name">{entry.name}</span>
                <span className="lb-metric">
                  {mode === 'challenge10m'
                    ? `${entry.solved}문제`
                    : formatElapsedPrecision(entry.elapsedMs)}
                </span>
                <span className="lb-sub">
                  {entry.attempts > 0 ? `${entry.attempts}회 / ` : ''}
                  {formatShortDate(entry.createdAt)}
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
