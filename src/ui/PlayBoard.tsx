import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lightbulb, Sparkles, CheckCircle2, Timer, Info } from 'lucide-react'
import { computeKeypadSignals, normalizeClassicToken } from '../engine/signal'
import type { GameMode, GuessRow, SubjectId, TokenKeyGroup } from '../engine/types'
import type { RevealedAnswer } from '../multiplayer/types'
import { SignalTile } from './SignalTile'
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
  disabled?: boolean
  showHintButton?: boolean
  /** Optional authoritative round deadline timestamp (ms) */
  endsAt?: number | null
  /** Revealed answer & explanation (shown once solved or round ends) */
  revealedAnswer?: RevealedAnswer | null
  onSubmitGuess: (tokens: string[]) => void
  onNextPuzzle?: () => void
  nextLabel?: string
  statusBanner?: string | null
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
  disabled = false,
  showHintButton = true,
  endsAt = null,
  revealedAnswer = null,
  onSubmitGuess,
  onNextPuzzle,
  nextLabel = '다음 문제',
  statusBanner,
}: PlayBoardProps) {
  const targetLen = puzzle.tokenLength
  const [draft, setDraft] = useState<string[]>(() => new Array<string>(targetLen).fill(''))
  const [cursor, setCursor] = useState(0)
  const [hintOpen, setHintOpen] = useState(false)
  const [shake, setShake] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [scrollCue, setScrollCue] = useState({ left: false, right: false })

  const gridScrollRef = useRef<HTMLDivElement | null>(null)
  const activeCellRefs = useRef<(HTMLDivElement | null)[]>([])

  const updateScrollCue = useCallback(() => {
    const scroller = gridScrollRef.current
    if (!scroller) return
    const maxLeft = scroller.scrollWidth - scroller.clientWidth
    setScrollCue({
      left: scroller.scrollLeft > 4,
      right: maxLeft - scroller.scrollLeft > 4,
    })
  }, [])

  // Reset draft whenever puzzle changes
  useEffect(() => {
    setDraft(new Array<string>(puzzle.tokenLength).fill(''))
    setCursor(0)
    setHintOpen(false)
    if (gridScrollRef.current) {
      gridScrollRef.current.scrollTo({ left: 0, top: 0 })
    }
    updateScrollCue()
  }, [puzzle.id, puzzle.tokenLength, updateScrollCue])

  // Live student countdown clock when endsAt is provided
  useEffect(() => {
    if (!endsAt || disabled) return
    const id = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [endsAt, disabled])

  // Keep active cell horizontally visible inside .signal-grid-scroll without jerking page vertical scroll
  useEffect(() => {
    const scroller = gridScrollRef.current
    const idx = Math.min(cursor, targetLen - 1)
    const el = activeCellRefs.current[idx]
    if (!scroller || !el) return
    const scRect = scroller.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const pad = 16
    if (elRect.left < scRect.left + pad) {
      const nextLeft = Math.max(0, scroller.scrollLeft - (scRect.left + pad - elRect.left))
      scroller.scrollTo({ left: nextLeft, behavior: 'smooth' })
    } else if (elRect.right > scRect.right - pad) {
      const nextLeft = scroller.scrollLeft + (elRect.right - (scRect.right - pad))
      scroller.scrollTo({ left: nextLeft, behavior: 'smooth' })
    }
    const t = window.setTimeout(updateScrollCue, 180)
    return () => window.clearTimeout(t)
  }, [cursor, targetLen, updateScrollCue])

  // After submitting a row, keep latest input row visible at bottom and reset horizontal scroll to col 1
  useEffect(() => {
    const scroller = gridScrollRef.current
    if (!scroller) return
    scroller.scrollTo({ left: 0, top: scroller.scrollHeight, behavior: 'smooth' })
    const t = window.setTimeout(updateScrollCue, 180)
    return () => window.clearTimeout(t)
  }, [rows.length, updateScrollCue])

  useEffect(() => {
    updateScrollCue()
    window.addEventListener('resize', updateScrollCue)
    return () => window.removeEventListener('resize', updateScrollCue)
  }, [updateScrollCue, targetLen])

  const solvedRow = useMemo(() => rows.find((r) => r.isSolved), [rows])
  const isSolved = Boolean(solvedRow)
  const remainingSec = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null
  const timedOut = remainingSec !== null && remainingSec <= 0
  const locked = disabled || isSolved || timedOut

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

  const showRevealCard = isSolved || Boolean(revealedAnswer && disabled)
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
          {remainingSec !== null && (
            <span className={`meta-pill meta-timer ${remainingSec <= 20 ? 'urgent' : ''}`}>
              <Timer size={13} /> {formatClock(remainingSec)}
            </span>
          )}
        </div>

        {showHintButton && puzzle.hint && !isSolved && (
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

      {targetLen >= 11 && !showRevealCard && (
        <div className="grid-position-bar" aria-live="polite">
          <span>
            입력 칸 <strong>{Math.min(cursor + 1, targetLen)}</strong> / {targetLen}
          </span>
          {(scrollCue.left || scrollCue.right) && (
            <span className="grid-scroll-cue">
              {scrollCue.left ? '← 왼쪽에 칸 더 있음' : ''}
              {scrollCue.left && scrollCue.right ? '  ' : ''}
              {scrollCue.right ? '오른쪽에 칸 더 있음 →' : ''}
            </span>
          )}
        </div>
      )}

      {/* Unified horizontal scroll container so 11~13 token boards stay aligned & readable on 375px phones */}
      <div
        ref={gridScrollRef}
        className="signal-grid-scroll"
        onScroll={updateScrollCue}
      >
        <div
          className={`signal-grid ${targetLen >= 11 ? 'signal-grid-wide' : ''}`}
          style={{ ['--cols' as string]: targetLen }}
        >
          {rows.map((row, rIdx) => (
            <div key={rIdx} className="signal-row">
              <span className="row-num">{rIdx + 1}</span>
              <div className="signal-row-cells">
                {row.tokens.map((tok, cIdx) => (
                  <SignalTile key={cIdx} index={cIdx} token={tok} signal={row.signals[cIdx]} />
                ))}
              </div>
            </div>
          ))}

          {!isSolved && !disabled && !timedOut && (
            <div className={`signal-row signal-row-input ${shake ? 'shake' : ''}`}>
              <span className="row-num">{rows.length + 1}</span>
              <div className="signal-row-cells">
                {draft.map((tok, cIdx) => (
                  <div
                    key={cIdx}
                    ref={(el) => {
                      activeCellRefs.current[cIdx] = el
                    }}
                  >
                    <SignalTile
                      index={cIdx}
                      token={tok}
                      active={cursor === cIdx}
                      onClick={() => setCursor(cIdx)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {showRevealCard && (
        <div className={`solved-card ${!isSolved ? 'revealed-only' : ''}`} role="status" aria-live="polite">
          <div className="solved-head">
            {isSolved ? (
              <CheckCircle2 size={24} className="solved-icon" />
            ) : (
              <Info size={24} className="revealed-icon" />
            )}
            <div>
              <strong>{isSolved ? '정답입니다!' : '라운드가 종료되었습니다'}</strong>
              <span>
                {isSolved
                  ? `${rows.length}번 만에 수식을 맞혔어요.`
                  : revealedAnswer?.explanation
                    ? '공개된 정답 수식과 교과 해설을 확인해 보세요.'
                    : '공개된 정답을 확인하세요.'}
              </span>
            </div>
          </div>

          {revealedAnswer && (
            <div className="solved-equation">{revealedAnswer.tokens.join(' ')}</div>
          )}

          {revealedAnswer?.explanation && (
            <div className="solved-explain">
              <Sparkles size={16} />
              <p>{revealedAnswer.explanation}</p>
            </div>
          )}

          {onNextPuzzle && (
            <button type="button" className="btn-primary solved-next-btn" onClick={onNextPuzzle}>
              {nextLabel}
            </button>
          )}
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
