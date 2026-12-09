import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Lightbulb, Sparkles, CheckCircle2, Timer, Info, ChevronDown, ChevronUp } from 'lucide-react'
import { computeKeypadSignals, normalizeClassicToken } from '../engine/signal'
import type { GameMode, GuessRow, SubjectId, TokenKeyGroup } from '../engine/types'
import type { RevealedAnswer } from '../multiplayer/types'
import { SignalTile } from './SignalTile'
import { MathEquation } from './MathToken'
import { TokenKeypad } from './TokenKeypad'
import { playBackspace, playError, playSolveFanfare, playSubmit, playTap } from './sound'

export interface PlayablePuzzleMeta {
  id: string
  mode: GameMode
  subject: SubjectId
  unit?: string
  title?: string
  tokenLength: number
  given?: string
  hint?: string
}

interface PlayBoardProps {
  puzzle: PlayablePuzzleMeta
  keyGroups: TokenKeyGroup[]
  rows: GuessRow[]
  /** Tokens currently in-flight over the network before host returns immediate graded signals */
  pendingTokens?: string[] | null
  /** True when the player already submitted in this turn and must wait for others (own signals already visible!) */
  turnLocked?: boolean
  /** True when room uses unlimited per-turn time (timeLimitSec === 0) */
  unlimitedTime?: boolean
  /** Restored draft if an in-flight guess was not accepted (e.g. turn closed before arrival) */
  recoveredDraft?: { key: string; tokens: string[] } | null
  disabled?: boolean
  showHintButton?: boolean
  /** Optional authoritative per-turn deadline timestamp (ms) */
  endsAt?: number | null
  /** Host-to-client clock offset in ms (hostNow - localNow) for synchronized countdown */
  clockOffsetMs?: number
  /** When true (multiplayer mid-turn), keep normal board + green row visible until round/turn ends */
  deferRevealUntilRoundEnd?: boolean
  /** Revealed answer & explanation (shown once solved or round ends) */
  revealedAnswer?: RevealedAnswer | null
  /** Custom title/subtitle for reveal card (e.g. draw rematch or mode result) */
  revealTitle?: string | null
  revealSubtitle?: string | null
  revealTone?: 'win' | 'draw' | 'neutral'
  onSubmitGuess: (tokens: string[]) => void
  onNextPuzzle?: () => void
  nextLabel?: string
  statusBanner?: ReactNode
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function PlayBoard({
  puzzle,
  keyGroups,
  rows,
  pendingTokens = null,
  turnLocked = false,
  unlimitedTime = false,
  recoveredDraft = null,
  disabled = false,
  showHintButton = true,
  endsAt = null,
  clockOffsetMs = 0,
  deferRevealUntilRoundEnd = false,
  revealedAnswer = null,
  revealTitle = null,
  revealSubtitle = null,
  revealTone,
  onSubmitGuess,
  onNextPuzzle,
  nextLabel = '다음 문제',
  statusBanner,
}: PlayBoardProps) {
  const targetLen = puzzle.tokenLength
  const [draft, setDraft] = useState<string[]>(() => new Array<string>(targetLen).fill(''))
  const [cursor, setCursor] = useState(0)
  const [hintOpen, setHintOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [shake, setShake] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const gridScrollRef = useRef<HTMLDivElement | null>(null)

  // Reset draft whenever puzzle changes
  useEffect(() => {
    setDraft(new Array<string>(puzzle.tokenLength).fill(''))
    setCursor(0)
    setHintOpen(false)
    setHistoryOpen(false)
    if (gridScrollRef.current) {
      gridScrollRef.current.scrollTo({ left: 0, top: 0 })
    }
  }, [puzzle.id, puzzle.tokenLength])

  // Restore draft automatically if an in-flight submission was not accepted in time
  useEffect(() => {
    if (!recoveredDraft || recoveredDraft.tokens.length !== puzzle.tokenLength) return
    setDraft([...recoveredDraft.tokens])
    setCursor(puzzle.tokenLength)
  }, [recoveredDraft, puzzle.tokenLength])

  // Live student countdown clock synced immediately whenever endsAt changes
  useEffect(() => {
    setNow(Date.now())
    if (!endsAt || disabled) return
    const id = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(id)
  }, [endsAt, disabled])

  // After submitting a row or entering pending wait, keep latest row visible at bottom
  useEffect(() => {
    const scroller = gridScrollRef.current
    if (!scroller) return
    scroller.scrollTo({ left: 0, top: scroller.scrollHeight, behavior: 'smooth' })
  }, [rows.length, pendingTokens])

  const solvedRow = useMemo(() => rows.find((r) => r.isSolved), [rows])
  const isSolved = Boolean(solvedRow)
  const remainingSec = endsAt ? Math.max(0, Math.ceil((endsAt - (now + clockOffsetMs)) / 1000)) : null
  const isWaitingTurn = Boolean(pendingTokens) || turnLocked
  // Host is authoritative for turn expiry; do not prematurely lock local input due to minor clock skew (P1-2)
  const locked = disabled || isSolved || isWaitingTurn

  useEffect(() => {
    if (isSolved) playSolveFanfare()
  }, [isSolved])

  const keySignals = useMemo(() => computeKeypadSignals(rows), [rows])
  const allowedTokens = useMemo(
    () => new Set(keyGroups.flatMap((g) => g.tokens)),
    [keyGroups],
  )

  const handleToken = useCallback(
    (tok: string) => {
      if (locked) return
      playTap()
      setDraft((prev) => {
        const next = [...prev]
        const idx = cursor < targetLen ? cursor : targetLen - 1
        next[idx] = tok
        return next
      })
      setCursor((c) => Math.min(targetLen, c + 1))
    },
    [cursor, locked, targetLen],
  )

  const handleBackspace = useCallback(() => {
    if (locked) return
    playBackspace()
    setDraft((prev) => {
      const next = [...prev]
      if (cursor > 0 && (cursor >= targetLen || !next[cursor])) {
        next[cursor - 1] = ''
        setCursor(cursor - 1)
      } else if (cursor < targetLen && next[cursor]) {
        next[cursor] = ''
      } else if (cursor > 0) {
        next[cursor - 1] = ''
        setCursor(cursor - 1)
      }
      return next
    })
  }, [cursor, locked, targetLen])

  const handleClear = useCallback(() => {
    if (locked) return
    playBackspace()
    setDraft(new Array<string>(targetLen).fill(''))
    setCursor(0)
  }, [locked, targetLen])

  const canSubmit = draft.every((t) => t !== '')

  const handleSubmit = useCallback(() => {
    if (locked) return
    if (!canSubmit) {
      playError()
      setShake(true)
      window.setTimeout(() => setShake(false), 360)
      return
    }
    playSubmit()
    onSubmitGuess(draft)
    setDraft(new Array<string>(targetLen).fill(''))
    setCursor(0)
  }, [canSubmit, draft, locked, onSubmitGuess, targetLen])

  // Mode-aware physical keyboard support that respects focused buttons/inputs/modals
  useEffect(() => {
    if (locked) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === 'Enter') {
        // Respect native button/link activation when focused via keyboard navigation
        if (tag === 'BUTTON' || tag === 'A') return
        e.preventDefault()
        handleSubmit()
        return
      }
      if (e.key === 'Backspace') {
        e.preventDefault()
        handleBackspace()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        handleClear()
        return
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setCursor((c) => Math.max(0, c - 1))
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        setCursor((c) => Math.min(targetLen - 1, c + 1))
        return
      }

      // Mode-specific aliases first: '-' -> '−', '*' -> '×', '/' -> ('÷' in classic, '/' in highschool)
      if (e.key === '-' && allowedTokens.has('−')) {
        e.preventDefault()
        handleToken('−')
        return
      }
      if (e.key === '*' && allowedTokens.has('×')) {
        e.preventDefault()
        handleToken('×')
        return
      }
      if (e.key === '/') {
        if (puzzle.mode === 'classic' && allowedTokens.has('÷')) {
          e.preventDefault()
          handleToken('÷')
          return
        }
        if (allowedTokens.has('/')) {
          e.preventDefault()
          handleToken('/')
          return
        }
      }
      if (allowedTokens.has(e.key)) {
        e.preventDefault()
        handleToken(e.key)
        return
      }
      if (puzzle.mode === 'classic') {
        const norm = normalizeClassicToken(e.key)
        if (norm && allowedTokens.has(norm)) {
          e.preventDefault()
          handleToken(norm)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [allowedTokens, handleBackspace, handleClear, handleSubmit, handleToken, locked, puzzle.mode, targetLen])

  const showRevealCard =
    (isSolved && !deferRevealUntilRoundEnd) || Boolean(revealedAnswer && disabled)
  const effectiveTone = revealTone ?? (isSolved ? 'win' : 'neutral')
  const unitParts = puzzle.unit?.split(' / ') ?? []

  return (
    <div className="playboard">
      <div className="puzzle-meta-bar">
        <div className="puzzle-meta-tags">
          {puzzle.mode === 'classic' ? (
            <>
              <span className="meta-pill meta-unit">클래식</span>
              <span className="meta-pill meta-title">사칙연산과 거듭제곱</span>
            </>
          ) : (
            <>
              {unitParts[0] && <span className="meta-pill meta-unit">{unitParts[0]}</span>}
              {unitParts[1] && <span className="meta-pill meta-sub-unit">{unitParts[1]}</span>}
              {puzzle.title && <span className="meta-pill meta-title">{puzzle.title}</span>}
            </>
          )}
          <span className="meta-pill meta-len">{targetLen}칸</span>
          {remainingSec !== null ? (
            <span className={`meta-pill meta-timer ${remainingSec <= 15 ? 'urgent' : ''}`}>
              <Timer size={13} /> {formatClock(remainingSec)}
            </span>
          ) : unlimitedTime && !disabled ? (
            <span className="meta-pill meta-timer">
              <Timer size={13} /> 무제한
            </span>
          ) : null}
        </div>

        {showHintButton && puzzle.hint && !showRevealCard && (
          <button
            type="button"
            className={`hint-toggle-btn ${hintOpen ? 'open' : ''}`}
            onClick={() => setHintOpen((v) => !v)}
          >
            <Lightbulb size={15} /> {hintOpen ? '힌트 숨기기' : '단원 힌트'}
          </button>
        )}
      </div>

      {puzzle.given && !showRevealCard && (
        <div className="given-box">
          <span className="given-tag">조건</span>
          <span>{puzzle.given}</span>
        </div>
      )}

      {hintOpen && puzzle.hint && !showRevealCard && (
        <div className="hint-box">
          <Lightbulb size={16} />
          <span>{puzzle.hint}</span>
        </div>
      )}

      {statusBanner && (
        <div className="status-banner" role="status" aria-live="polite">
          {statusBanner}
        </div>
      )}

      {/* One-screen answer reveal: rendered at TOP when round ends or solved so nothing is clipped below the fold */}
      {showRevealCard && (
        <div
          className={`solved-card ${effectiveTone === 'draw' ? 'draw-card' : effectiveTone === 'neutral' ? 'revealed-only' : ''}`}
          role="status"
          aria-live="polite"
        >
          <div className="solved-head">
            {effectiveTone === 'win' ? (
              <CheckCircle2 size={22} className="solved-icon" />
            ) : (
              <Info size={22} className="revealed-icon" />
            )}
            <div>
              <strong>
                {revealTitle ?? (isSolved ? '정답입니다!' : '라운드가 종료되었습니다')}
              </strong>
              <span>
                {revealSubtitle ??
                  (isSolved
                    ? `${rows.length}회 만에 수식을 맞혔어요.`
                    : revealedAnswer?.explanation
                      ? '공개된 정답 수식과 교과 해설을 확인해 보세요.'
                      : '공개된 정답을 확인하세요.')}
              </span>
            </div>
          </div>

          {(revealedAnswer?.tokens ?? solvedRow?.tokens) && (() => {
            const displayTokens = revealedAnswer?.tokens ?? solvedRow!.tokens
            return (
              <>
                <div
                  className={`solved-tiles-grid ${displayTokens.length >= 11 ? 'signal-grid-dense' : ''}`}
                  style={{ ['--cols' as string]: displayTokens.length }}
                >
                  {displayTokens.map((tok, i) => (
                    <SignalTile key={i} index={i} token={tok} signal="green" />
                  ))}
                </div>
                <div className="solved-equation">
                  <MathEquation tokens={displayTokens} />
                </div>
              </>
            )
          })()}

          {revealedAnswer?.explanation && (
            <div className="solved-explain">
              <Sparkles size={15} />
              <p>{revealedAnswer.explanation}</p>
            </div>
          )}

          <div className="solved-footer-actions">
            {rows.length > 0 && (
              <button
                type="button"
                className="btn-ghost btn-sm solved-history-toggle"
                onClick={() => setHistoryOpen((v) => !v)}
              >
                {historyOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                내 풀이 기록 ({rows.length}회)
              </button>
            )}
            {onNextPuzzle && (
              <button type="button" className="btn-primary solved-next-btn" onClick={onNextPuzzle}>
                {nextLabel}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-width responsive grid: shown live while playing, or toggled cleanly on answer reveal */}
      {(!showRevealCard || historyOpen) && (
        <div ref={gridScrollRef} className="signal-grid-scroll">
          <div
            className={`signal-grid ${targetLen >= 11 ? 'signal-grid-dense' : ''}`}
            style={{ ['--cols' as string]: targetLen }}
          >
            {rows.map((row, rIdx) => (
              <div key={rIdx} className="signal-row">
                <div className="signal-row-cells">
                  {row.tokens.map((tok, cIdx) => (
                    <SignalTile key={cIdx} index={cIdx} token={tok} signal={row.signals[cIdx]} />
                  ))}
                </div>
              </div>
            ))}

            {pendingTokens && !isSolved && !disabled && (
              <div className="signal-row signal-row-pending" aria-label="제출 전송 중">
                <div className="signal-row-cells">
                  {pendingTokens.map((tok, cIdx) => (
                    <SignalTile key={cIdx} index={cIdx} token={tok} />
                  ))}
                </div>
              </div>
            )}

            {!isSolved && !disabled && !isWaitingTurn && (
              <div className={`signal-row signal-row-input ${shake ? 'shake' : ''}`}>
                <div className="signal-row-cells">
                  {draft.map((tok, cIdx) => (
                    <SignalTile
                      key={cIdx}
                      index={cIdx}
                      token={tok}
                      active={cursor === cIdx}
                      onClick={() => setCursor(cIdx)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!showRevealCard && (
        <TokenKeypad
          groups={keyGroups}
          keySignals={keySignals}
          canSubmit={canSubmit}
          disabled={locked}
          onToken={handleToken}
          onBackspace={handleBackspace}
          onClear={handleClear}
          onSubmit={handleSubmit}
        />
      )}
    </div>
  )
}
