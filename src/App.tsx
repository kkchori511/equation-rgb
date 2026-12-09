import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Sparkles,
  Timer,
  Zap,
  BookOpen,
  Users,
  Volume2,
  VolumeX,
  HelpCircle,
  Trophy,
  RotateCcw,
  Eye,
  X,
  Shuffle,
  Play,
  LogIn,
  CheckCircle2,
} from 'lucide-react'
import { CLASSIC_KEY_GROUPS, generateClassicPuzzle } from './engine/classic'
import {
  SUBJECTS,
  TOTAL_HS_TEMPLATES,
  TOTAL_HS_VARIANTS,
  generateHighSchoolPuzzle,
  getHighSchoolKeyGroups,
} from './engine/highschool'
import { evaluateSignals, isAllGreen } from './engine/signal'
import type { GameMode, GuessRow, Puzzle, SubjectId, TokenKeyGroup } from './engine/types'
import { useRoom } from './multiplayer/useRoom'
import {
  formatElapsedPrecision,
  loadBestTimeAttackMs,
  loadSavedSoloName,
  normalizeElapsedMs,
  saveBestTimeAttackMs,
  submitLeaderboardEntry,
  syncUnsyncedLocalEntries,
  type LeaderboardMode,
  type LeaderboardSource,
} from './net/leaderboard'
import { AppSignature } from './ui/AppSignature'
import { LeaderboardPanel } from './ui/LeaderboardPanel'
import { MultiplayerHub } from './ui/MultiplayerHub'
import { PlayBoard } from './ui/PlayBoard'
import { SignalTile } from './ui/SignalTile'
import { MathEquation } from './ui/MathToken'
import { isSoundMuted, setSoundMuted } from './ui/sound'

type Screen = 'home' | 'solo' | 'challenge' | 'timeattack' | 'multi'

const BEST_CHALLENGE_KEY = 'equation-rgb:best-10m'
const CHALLENGE_DURATION_SEC = 600 // 10 minutes
const TIMEATTACK_TARGET_COUNT = 3
const TIMEATTACK_ADVANCE_DELAY_MS = 800

function loadBestChallenge(): number {
  try {
    return Number(localStorage.getItem(BEST_CHALLENGE_KEY) || '0') || 0
  } catch {
    return 0
  }
}

function saveBestChallenge(score: number): void {
  try {
    const prev = loadBestChallenge()
    if (score > prev) localStorage.setItem(BEST_CHALLENGE_KEY, String(score))
  } catch {
    // ignore
  }
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}

export function App() {
  const [screen, setScreen] = useState<Screen>('home')
  // 1번: 싱글플레이 기본 모드를 클래식으로 설정
  const [homeSingleMode, setHomeSingleMode] = useState<GameMode>('classic')
  const [multiInitialTab, setMultiInitialTab] = useState<'create' | 'join'>('create')
  const [muted, setMuted] = useState(() => isSoundMuted())
  const [helpOpen, setHelpOpen] = useState(false)
  const [leaderboardModalOpen, setLeaderboardModalOpen] = useState(false)
  const [leaderboardModalTab, setLeaderboardModalTab] = useState<LeaderboardMode>('challenge10m')

  // Solo / Challenge / TimeAttack puzzle state
  const [soloMode, setSoloMode] = useState<GameMode>('classic')
  const [soloSubject, setSoloSubject] = useState<SubjectId>('common-2')
  const [puzzle, setPuzzle] = useState<Puzzle>(() => generateClassicPuzzle())
  const [rows, setRows] = useState<GuessRow[]>([])
  const [revealedAnswer, setRevealedAnswer] = useState(false)

  // 10-min challenge state (monotonic deadline prevents sleep/throttle drift — P1-2)
  const [challengeLeft, setChallengeLeft] = useState(CHALLENGE_DURATION_SEC)
  const [challengeSolved, setChallengeSolved] = useState(0)
  const [challengeAttempts, setChallengeAttempts] = useState(0)
  const [challengeFinished, setChallengeFinished] = useState(false)
  const [bestChallenge, setBestChallenge] = useState(() => loadBestChallenge())
  const challengeEndsMonoRef = useRef<number | null>(null)

  // 3-puzzle time attack state (monotonic stopwatch + accurate displayed puzzle index — P1-2, P2-5)
  const [taElapsedMs, setTaElapsedMs] = useState(0)
  const [taSolved, setTaSolved] = useState(0)
  const [taDisplayIndex, setTaDisplayIndex] = useState(1)
  const [taAttempts, setTaAttempts] = useState(0)
  const [taFinished, setTaFinished] = useState(false)
  const [taAdvancing, setTaAdvancing] = useState(false)
  const [bestTimeAttackMs, setBestTimeAttackMs] = useState(() => loadBestTimeAttackMs())
  const taStartMonoRef = useRef<number | null>(null)
  const taAdvanceTimerRef = useRef<number | null>(null)

  // Per-run scoped leaderboard submission state (prevents late async responses colliding with retries — P1-4)
  const activeRunIdRef = useRef<string>('')
  const [recordName, setRecordName] = useState(() => loadSavedSoloName())
  const [recordSubmitting, setRecordSubmitting] = useState(false)
  const [recordSubmittedId, setRecordSubmittedId] = useState<string | null>(null)
  const [recordSource, setRecordSource] = useState<LeaderboardSource | null>(null)
  const [recordNotice, setRecordNotice] = useState<string | null>(null)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [leaderboardRefreshKey, setLeaderboardRefreshKey] = useState(0)
  const modalTriggerRef = useRef<HTMLElement | null>(null)

  const roomApi = useRoom()

  const clearTaAdvanceTimer = useCallback(() => {
    if (taAdvanceTimerRef.current !== null) {
      window.clearTimeout(taAdvanceTimerRef.current)
      taAdvanceTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTaAdvanceTimer, [clearTaAdvanceTimer])

  // On app load, automatically sync any previously local-only leaderboard records to the shared cloud TOP 10
  useEffect(() => {
    void syncUnsyncedLocalEntries('challenge10m')
    void syncUnsyncedLocalEntries('timeattack3')
  }, [])

  const resetRecordSubmission = useCallback((newRunId: string) => {
    activeRunIdRef.current = newRunId
    setRecordSubmitting(false)
    setRecordSubmittedId(null)
    setRecordSource(null)
    setRecordNotice(null)
    setRecordError(null)
  }, [])

  const generatePuzzle = useCallback(
    (mode: GameMode, subject: SubjectId, exactLength?: number): Puzzle => {
      return mode === 'classic'
        ? generateClassicPuzzle()
        : generateHighSchoolPuzzle(subject, Math.random, undefined, exactLength)
    },
    [],
  )

  const getKeyGroups = useCallback((mode: GameMode, subject: SubjectId): TokenKeyGroup[] => {
    return mode === 'classic' ? CLASSIC_KEY_GROUPS : getHighSchoolKeyGroups(subject)
  }, [])

  const startSolo = useCallback(
    (mode: GameMode, subject: SubjectId = 'all') => {
      clearTaAdvanceTimer()
      setTaAdvancing(false)
      setSoloMode(mode)
      setSoloSubject(subject)
      setPuzzle(generatePuzzle(mode, subject))
      setRows([])
      setRevealedAnswer(false)
      setScreen('solo')
    },
    [clearTaAdvanceTimer, generatePuzzle],
  )

  const startChallenge = useCallback(() => {
    clearTaAdvanceTimer()
    setTaAdvancing(false)
    const runId = `ch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    resetRecordSubmission(runId)
    challengeEndsMonoRef.current = performance.now() + CHALLENGE_DURATION_SEC * 1000
    setSoloMode('classic')
    setSoloSubject('all')
    setPuzzle(generateClassicPuzzle())
    setRows([])
    setRevealedAnswer(false)
    setChallengeLeft(CHALLENGE_DURATION_SEC)
    setChallengeSolved(0)
    setChallengeAttempts(0)
    setChallengeFinished(false)
    setScreen('challenge')
  }, [clearTaAdvanceTimer, resetRecordSubmission])

  const startTimeAttack = useCallback(() => {
    clearTaAdvanceTimer()
    const runId = `ta-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    resetRecordSubmission(runId)
    taStartMonoRef.current = performance.now()
    setSoloMode('classic')
    setSoloSubject('all')
    setPuzzle(generateClassicPuzzle())
    setRows([])
    setRevealedAnswer(false)
    setTaElapsedMs(0)
    setTaSolved(0)
    setTaDisplayIndex(1)
    setTaAttempts(0)
    setTaFinished(false)
    setTaAdvancing(false)
    setScreen('timeattack')
  }, [clearTaAdvanceTimer, resetRecordSubmission])

  const openMulti = (initialTab: 'create' | 'join') => {
    clearTaAdvanceTimer()
    setTaAdvancing(false)
    activeRunIdRef.current = ''
    setMultiInitialTab(initialTab)
    setScreen('multi')
  }

  const openLeaderboardModal = (tab: LeaderboardMode) => {
    if (document.activeElement instanceof HTMLElement) {
      modalTriggerRef.current = document.activeElement
    }
    setLeaderboardModalTab(tab)
    setLeaderboardModalOpen(true)
  }

  const closeLeaderboardModal = useCallback(() => {
    setLeaderboardModalOpen(false)
    window.setTimeout(() => modalTriggerRef.current?.focus(), 0)
  }, [])

  const openHelpModal = () => {
    if (document.activeElement instanceof HTMLElement) {
      modalTriggerRef.current = document.activeElement
    }
    setHelpOpen(true)
  }

  const closeHelpModal = useCallback(() => {
    setHelpOpen(false)
    window.setTimeout(() => modalTriggerRef.current?.focus(), 0)
  }, [])

  // Keyboard Escape handler for accessible modals (P2-4)
  useEffect(() => {
    if (!leaderboardModalOpen && !helpOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (leaderboardModalOpen) closeLeaderboardModal()
        if (helpOpen) closeHelpModal()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeHelpModal, closeLeaderboardModal, helpOpen, leaderboardModalOpen])

  // Monotonic deadline countdown for 10-min challenge + visibilitychange sync (P1-2)
  useEffect(() => {
    if (screen !== 'challenge' || challengeFinished) return
    const syncRemaining = () => {
      const endsAt = challengeEndsMonoRef.current
      if (endsAt === null) return
      const leftMs = endsAt - performance.now()
      if (leftMs <= 0) {
        setChallengeLeft(0)
        setChallengeFinished(true)
      } else {
        setChallengeLeft(Math.ceil(leftMs / 1000))
      }
    }
    syncRemaining()
    const id = window.setInterval(syncRemaining, 250)
    document.addEventListener('visibilitychange', syncRemaining)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', syncRemaining)
    }
  }, [screen, challengeFinished])

  // Live monotonic stopwatch for 3-puzzle time attack (P1-2)
  useEffect(() => {
    if (screen !== 'timeattack' || taFinished) return
    const syncElapsed = () => {
      const startMono = taStartMonoRef.current
      if (startMono === null) return
      setTaElapsedMs(Math.max(0, Math.round(performance.now() - startMono)))
    }
    syncElapsed()
    const id = window.setInterval(syncElapsed, 50)
    document.addEventListener('visibilitychange', syncElapsed)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', syncElapsed)
    }
  }, [screen, taFinished])

  const handleSoloGuess = useCallback(
    (tokens: string[]) => {
      if (screen === 'timeattack' && (taFinished || taAdvancing)) return
      if (screen === 'challenge') {
        if (challengeFinished) return
        // Enforce authoritative monotonic deadline before grading (P1-2)
        if (
          challengeEndsMonoRef.current !== null &&
          performance.now() >= challengeEndsMonoRef.current
        ) {
          setChallengeLeft(0)
          setChallengeFinished(true)
          return
        }
      }

      const signals = evaluateSignals(tokens, puzzle.tokens)
      const solved = isAllGreen(signals)
      const now = Date.now()
      const nextRow: GuessRow = {
        tokens,
        signals,
        isSolved: solved,
        submittedAt: now,
      }
      setRows((prev) => [...prev, nextRow])

      if (screen === 'challenge') {
        setChallengeAttempts((c) => c + 1)
        if (solved) {
          setChallengeSolved((n) => {
            const next = n + 1
            saveBestChallenge(next)
            setBestChallenge((b) => Math.max(b, next))
            return next
          })
        }
        return
      }

      if (screen === 'timeattack') {
        setTaAttempts((c) => c + 1)
        if (solved) {
          const nextSolved = taSolved + 1
          setTaSolved(nextSolved)
          if (nextSolved >= TIMEATTACK_TARGET_COUNT) {
            const rawElapsed =
              taStartMonoRef.current !== null ? performance.now() - taStartMonoRef.current : 1000
            const finalElapsed = Math.max(1000, normalizeElapsedMs(rawElapsed))
            setTaElapsedMs(finalElapsed)
            setTaFinished(true)
            saveBestTimeAttackMs(finalElapsed)
            setBestTimeAttackMs((prev) => (prev === 0 ? finalElapsed : Math.min(prev, finalElapsed)))
          } else {
            setTaAdvancing(true)
            clearTaAdvanceTimer()
            const prevEq = puzzle.tokens.join('')
            const nextDisplayIdx = nextSolved + 1
            taAdvanceTimerRef.current = window.setTimeout(() => {
              let nextPuzzle = generateClassicPuzzle()
              for (let tries = 0; tries < 5 && nextPuzzle.tokens.join('') === prevEq; tries++) {
                nextPuzzle = generateClassicPuzzle()
              }
              setPuzzle(nextPuzzle)
              setRows([])
              setRevealedAnswer(false)
              setTaDisplayIndex(nextDisplayIdx)
              setTaAdvancing(false)
              taAdvanceTimerRef.current = null
            }, TIMEATTACK_ADVANCE_DELAY_MS)
          }
        }
      }
    },
    [
      challengeFinished,
      clearTaAdvanceTimer,
      puzzle.tokens,
      screen,
      taAdvancing,
      taFinished,
      taSolved,
    ],
  )

  const handleNextSoloPuzzle = useCallback(() => {
    const next =
      soloMode === 'classic'
        ? generateClassicPuzzle()
        : generateHighSchoolPuzzle(
            soloSubject,
            Math.random,
            puzzle.id.split('-').slice(0, -2).join('-'),
          )
    setPuzzle(next)
    setRows([])
    setRevealedAnswer(false)
  }, [puzzle.id, soloMode, soloSubject])

  const handleSubmitLeaderboard = async (mode: LeaderboardMode) => {
    if (recordSubmitting || recordSubmittedId) return
    const runId = activeRunIdRef.current
    if (!runId) return
    setRecordError(null)
    setRecordNotice(null)
    setRecordSubmitting(true)
    try {
      const res = await submitLeaderboardEntry({
        runId,
        mode,
        name: recordName,
        solved: mode === 'challenge10m' ? challengeSolved : TIMEATTACK_TARGET_COUNT,
        elapsedMs: mode === 'challenge10m' ? CHALLENGE_DURATION_SEC * 1000 : taElapsedMs,
        attempts: mode === 'challenge10m' ? challengeAttempts : taAttempts,
      })
      // Ignore stale completion if user already restarted or left this run (P1-4)
      if (activeRunIdRef.current !== runId) return
      setRecordSubmittedId(res.entry.id)
      setRecordSource(res.source)
      setLeaderboardRefreshKey((k) => k + 1)
      setRecordNotice(
        res.source === 'firebase'
          ? res.topTenIncluded
            ? '전체 TOP 10 순위표에 기록이 등록되었습니다!'
            : '기록이 제출되었습니다. (현재 전체 TOP 10 기준 밖입니다)'
          : '연결 지연 또는 오프라인 상태로 이 기기 순위표에 기록이 저장되었습니다.',
      )
    } catch (err) {
      if (activeRunIdRef.current !== runId) return
      setRecordError(err instanceof Error ? err.message : '기록 등록에 실패했습니다.')
    } finally {
      if (activeRunIdRef.current === runId) {
        setRecordSubmitting(false)
      }
    }
  }

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setSoundMuted(next)
  }

  const goHome = () => {
    clearTaAdvanceTimer()
    setTaAdvancing(false)
    activeRunIdRef.current = ''
    setScreen('home')
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <AppSignature />
          {screen !== 'home' && !roomApi.room && (
            <button type="button" className="top-icon-btn" onClick={goHome}>
              ← 홈
            </button>
          )}
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="top-icon-btn"
            onClick={openHelpModal}
            aria-label="게임 방법"
          >
            <HelpCircle size={16} /> <span className="hide-xs">규칙</span>
          </button>

          <button
            type="button"
            className="top-icon-btn"
            onClick={toggleMute}
            aria-label={muted ? '소리 켜기' : '소리 끄기'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </header>

      <main className="main-content">
        {screen === 'home' && (
          <>
            <section className="home-hero">
              <div>
                <span className="hero-eyebrow">
                  <Sparkles size={14} /> 고등수학 7과목 지원
                </span>
                <h1 className="hero-title">
                  수식 <span className="hero-title-accent">신호등</span>
                </h1>
                <p className="hero-desc">
                  신호등 색을 단서로 숨은 수식을 맞혀 보세요.
                  <br />
                  클래식 9칸과 고등수학 7과목을 풀 수 있고, 반 대항전은 전자칠판으로 실시간
                  중계할 수 있습니다.
                </p>

                <div className="hero-quick-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => openMulti('join')}
                  >
                    <LogIn size={16} /> 방 코드로 입장
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => startSolo(homeSingleMode, 'all')}
                  >
                    <Play size={16} /> 바로 혼자 풀기
                  </button>
                </div>

                <div className="hero-sample-row" aria-label="예시 수식 신호">
                  {[
                    { t: '(', s: 'green' as const },
                    { t: 'x', s: 'green' as const },
                    { t: '−', s: 'yellow' as const },
                    { t: '1', s: 'green' as const },
                    { t: ')', s: 'green' as const },
                    { t: '^', s: 'green' as const },
                    { t: '2', s: 'green' as const },
                    { t: '=', s: 'green' as const },
                    { t: '9', s: 'red' as const },
                  ].map((item, idx) => (
                    <div key={idx} className="hero-mini-tile">
                      <SignalTile index={idx} token={item.t} signal={item.s} />
                    </div>
                  ))}
                </div>
              </div>

              <div className="hero-art">
                <img
                  src="./assets/hero-signal.svg"
                  alt=""
                  onError={(e) => {
                    ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                  }}
                />
              </div>
            </section>

            <section className="home-sections">
              {/* Singleplay Card — Toggle between Classic (default) & High School Math */}
              <div className="home-panel">
                <div className="home-panel-head">
                  <h2>
                    <Play size={20} color="#009b40" /> 싱글플레이
                  </h2>
                  <div
                    className="segmented-tabs segmented-sm"
                    role="tablist"
                    aria-label="싱글플레이 모드 선택"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={homeSingleMode === 'classic'}
                      className={homeSingleMode === 'classic' ? 'active' : ''}
                      onClick={() => setHomeSingleMode('classic')}
                    >
                      클래식
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={homeSingleMode === 'highschool'}
                      className={homeSingleMode === 'highschool' ? 'active' : ''}
                      onClick={() => setHomeSingleMode('highschool')}
                    >
                      고등수학
                    </button>
                  </div>
                </div>

                {homeSingleMode === 'classic' ? (
                  <>
                    <p className="panel-desc">
                      숫자 <code>0~9</code>와 기호 <code>+ − × ÷ = ^</code>로 이루어진 9칸 등식을
                      맞힙니다. 제출하는 수식은 계산이 맞지 않아도 되며, 9칸이 모두 초록이면
                      정답입니다.
                    </p>
                    <div className="classic-action-stack">
                      <div className="home-btn-row">
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => startSolo('classic', 'all')}
                        >
                          <Play size={16} /> 혼자 연습하기
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={() => openLeaderboardModal('challenge10m')}
                        >
                          <Trophy size={16} color="#b58027" /> 순위표 (TOP 10)
                        </button>
                      </div>

                      <div className="classic-record-modes">
                        <button
                          type="button"
                          className="record-mode-btn"
                          onClick={startChallenge}
                        >
                          <span className="record-mode-main">
                            <Timer size={17} color="#0758ff" />
                            <span>
                              <strong>10분 챌린지</strong>
                              <small>제한 시간 안에 최대한 많은 문제 풀기</small>
                            </span>
                          </span>
                          <span className="record-mode-badge">
                            {bestChallenge > 0 ? `최고 ${bestChallenge}문제` : '도전'}
                          </span>
                        </button>

                        <button
                          type="button"
                          className="record-mode-btn"
                          onClick={startTimeAttack}
                        >
                          <span className="record-mode-main">
                            <Zap size={17} color="#b58027" />
                            <span>
                              <strong>3문제 타임어택</strong>
                              <small>랜덤 3문제 연속 해결 최단 시간 기록</small>
                            </span>
                          </span>
                          <span className="record-mode-badge gold">
                            {bestTimeAttackMs > 0
                              ? `최고 ${formatElapsedPrecision(bestTimeAttackMs)}`
                              : '도전'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="panel-desc">
                      2022 개정 교육과정 고등수학 7과목({TOTAL_HS_TEMPLATES}유형,{' '}
                      {TOTAL_HS_VARIANTS.toLocaleString()}문제)을 전용 기호 키패드로 풀고, 맞히면
                      단원 해설을 확인할 수 있습니다.
                    </p>
                    <div className="home-btn-row">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => startSolo('highschool', 'all')}
                      >
                        <Shuffle size={16} /> 무작위로 풀기
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          const panel = document.getElementById('hs-subject-panel')
                          panel?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          const heading = document.getElementById('hs-subject-heading')
                          heading?.focus({ preventScroll: true })
                        }}
                      >
                        <BookOpen size={16} /> 아래에서 과목 선택
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Multiplayer & Tournament Card */}
              <div className="home-panel">
                <div className="home-panel-head">
                  <h2>
                    <Users size={20} color="#0758ff" /> 멀티플레이
                  </h2>
                  <span className="panel-badge blue">중계 화면 지원</span>
                </div>
                <div className="multi-mode-pills">
                  <span>1 vs N</span>
                  <span>반 대항 토너먼트</span>
                  <span>소그룹 대결 (2~4명)</span>
                  <span>1:1 출제 대결</span>
                </div>

                <div className="home-btn-row">
                  <button type="button" className="btn-primary" onClick={() => openMulti('create')}>
                    <Trophy size={16} /> 방 만들기
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => openMulti('join')}>
                    <LogIn size={16} /> 방 코드로 입장
                  </button>
                </div>
              </div>
            </section>

            {/* 2022 High School Math Subjects — Shown when High School mode is selected in Singleplay */}
            {homeSingleMode === 'highschool' && (
              <section id="hs-subject-panel" className="home-panel">
                <div className="home-panel-head">
                  <div className="home-panel-title-group">
                    <h2 id="hs-subject-heading" tabIndex={-1}>
                      <BookOpen size={20} color="#b58027" /> 고등수학 과목 선택
                    </h2>
                    <span className="home-panel-sub">2022 개정 교육과정</span>
                  </div>
                  <span className="panel-badge gold">
                    7과목, {TOTAL_HS_TEMPLATES}유형, {TOTAL_HS_VARIANTS.toLocaleString()}문제
                  </span>
                </div>
                <p className="panel-desc">
                  과목별 전용 기호 키패드(토큰 1칸)로 원의 방정식, 로그, 미분과 적분, 확률과 통계,
                  벡터와 이차곡선까지 수업 단원에 맞춰 연습하고 맞히면 교과 해설을 확인할 수
                  있습니다.
                </p>

                <div className="subject-grid-8">
                  <button
                    type="button"
                    className="subject-card subject-card-all"
                    style={{
                      ['--sub-color' as string]: '#0758ff',
                      ['--soft-bg' as string]: 'linear-gradient(155deg, #e8f1ff 0%, #eafbf4 100%)',
                    }}
                    onClick={() => startSolo('highschool', 'all')}
                  >
                    <div className="subject-card-top">
                      <div className="subject-head-left">
                        <div className="subject-all-icon" aria-hidden="true">
                          <Shuffle size={18} />
                        </div>
                        <strong>고등수학 전체 과목</strong>
                      </div>
                    </div>
                    <span className="subject-len-strong">
                      9~13칸 (권장 11칸) / {TOTAL_HS_VARIANTS.toLocaleString()}문제
                    </span>
                    <span className="subject-units-meta">7개 과목 무작위 균등 출제</span>
                  </button>

                  {SUBJECTS.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      className="subject-card"
                      style={{
                        ['--sub-color' as string]: sub.color,
                        ['--soft-bg' as string]: sub.softBg,
                      }}
                      onClick={() => startSolo('highschool', sub.id)}
                    >
                      <div className="subject-card-top">
                        <div className="subject-head-left">
                          <svg className="subject-emblem" viewBox="0 0 64 64" aria-hidden="true">
                            <use href={`./assets/subjects-emblems.svg?v=2#${sub.id}`} />
                          </svg>
                          <strong>{sub.name}</strong>
                        </div>
                        <span className="subject-chip">{sub.badge}</span>
                      </div>
                      <span className="subject-len-strong">
                        {sub.recommendedLength} / {sub.variantCount}문제
                      </span>
                      <span className="subject-units-meta">{sub.description}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {(screen === 'solo' || screen === 'challenge' || screen === 'timeattack') && (
          <div className="solo-stage">
            <div className="solo-topbar">
              <div className="solo-topbar-left">
                {screen === 'solo' && (
                  <select
                    className="text-input subject-quick-select"
                    value={soloMode === 'classic' ? 'classic' : soloSubject}
                    onChange={(e) => {
                      const v = e.target.value
                      if (v === 'classic') startSolo('classic', 'all')
                      else startSolo('highschool', v as SubjectId)
                    }}
                  >
                    <option value="classic">클래식 (9칸)</option>
                    <optgroup label="고등수학">
                      <option value="all">전체 과목 (무작위)</option>
                      {SUBJECTS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                )}
                {screen === 'challenge' && (
                  <span className="panel-badge blue">10분 챌린지 (클래식 9칸)</span>
                )}
                {screen === 'timeattack' && (
                  <span className="panel-badge gold">3문제 타임어택 (클래식 9칸)</span>
                )}
              </div>

              <div className="solo-topbar-right">
                {screen === 'challenge' ? (
                  <div className="challenge-bar">
                    <span className={`challenge-timer ${challengeLeft <= 60 ? 'urgent' : ''}`}>
                      <Timer size={16} /> {formatClock(challengeLeft)}
                    </span>
                    <span>정답 {challengeSolved}문제</span>
                    <span>최고 {bestChallenge}</span>
                  </div>
                ) : screen === 'timeattack' ? (
                  <div className="challenge-bar">
                    <span className="challenge-timer">
                      <Zap size={16} /> {formatElapsedPrecision(taElapsedMs)}
                    </span>
                    <span>
                      진행 {taFinished ? TIMEATTACK_TARGET_COUNT : taDisplayIndex} /{' '}
                      {TIMEATTACK_TARGET_COUNT}
                    </span>
                    {bestTimeAttackMs > 0 && (
                      <span>최고 {formatElapsedPrecision(bestTimeAttackMs)}</span>
                    )}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => setRevealedAnswer((v) => !v)}
                    >
                      <Eye size={15} /> {revealedAnswer ? '정답 숨기기' : '정답 보기'}
                    </button>
                    <button type="button" className="btn-ghost btn-sm" onClick={handleNextSoloPuzzle}>
                      <RotateCcw size={15} /> 새 문제
                    </button>
                  </>
                )}
              </div>
            </div>

            {revealedAnswer && screen === 'solo' && (
              <div className="reveal-inline-card">
                <strong className="reveal-inline-eq">
                  정답: <MathEquation tokens={puzzle.tokens} />
                </strong>
                {puzzle.explanation && <span>{puzzle.explanation}</span>}
              </div>
            )}

            {screen === 'challenge' && challengeFinished ? (
              <div className="waiting-room-card record-result-card">
                <img
                  src="./assets/trophy-glow.svg"
                  alt=""
                  className="champion-trophy-img"
                  style={{ margin: '0 auto' }}
                />
                <h2>10분 챌린지 종료!</h2>
                <p className="result-summary-text">
                  총 <strong>{challengeSolved}문제</strong>를 맞혔습니다! (총 {challengeAttempts}회
                  시도, 개인 최고 <strong>{bestChallenge}문제</strong>)
                </p>

                {challengeSolved >= 1 ? (
                  <div className="record-submit-box">
                    {recordSubmittedId ? (
                      <div className="record-submitted-banner">
                        <CheckCircle2 size={18} />
                        <span>{recordNotice ?? '순위표에 기록이 등록되었습니다!'}</span>
                      </div>
                    ) : (
                      <>
                        <label className="field-label record-name-field">
                          <span>순위표 등록 이름</span>
                          <div className="record-submit-row">
                            <input
                              className="text-input"
                              value={recordName}
                              maxLength={16}
                              onChange={(e) => setRecordName(e.target.value)}
                              placeholder="부적절한 이름은 사용하지 마세요"
                              onKeyDown={(e) => {
                                if (
                                  e.key === 'Enter' &&
                                  !e.nativeEvent.isComposing &&
                                  e.keyCode !== 229
                                ) {
                                  void handleSubmitLeaderboard('challenge10m')
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={recordSubmitting || !recordName.trim()}
                              onClick={() => void handleSubmitLeaderboard('challenge10m')}
                            >
                              {recordSubmitting ? '등록 중...' : '기록 등록'}
                            </button>
                          </div>
                          <span className="name-warning-hint">
                            비속어나 부적절한 이름은 사용하지 마세요.
                          </span>
                        </label>
                        {recordError && <p className="inline-error">{recordError}</p>}
                      </>
                    )}
                  </div>
                ) : (
                  <p className="muted-note">1문제 이상 맞히면 TOP 10 순위표에 등록할 수 있습니다.</p>
                )}

                <LeaderboardPanel
                  mode="challenge10m"
                  highlightId={recordSubmittedId}
                  refreshKey={leaderboardRefreshKey}
                  forceLocal={recordSource === 'local'}
                />

                <div className="craft-actions">
                  <button type="button" className="btn-primary" onClick={startChallenge}>
                    다시 도전하기
                  </button>
                  <button type="button" className="btn-ghost" onClick={goHome}>
                    홈으로
                  </button>
                </div>
              </div>
            ) : screen === 'timeattack' && taFinished ? (
              <div className="waiting-room-card record-result-card">
                <img
                  src="./assets/trophy-glow.svg"
                  alt=""
                  className="champion-trophy-img"
                  style={{ margin: '0 auto' }}
                />
                <h2>3문제 타임어택 완료!</h2>
                <p className="result-summary-text">
                  총 소요 시간 <strong>{formatElapsedPrecision(taElapsedMs)}</strong> (총 {taAttempts}회
                  시도
                  {bestTimeAttackMs > 0
                    ? `, 개인 최고 ${formatElapsedPrecision(bestTimeAttackMs)}`
                    : ''}
                  )
                </p>

                <div className="record-submit-box">
                  {recordSubmittedId ? (
                    <div className="record-submitted-banner">
                      <CheckCircle2 size={18} />
                      <span>{recordNotice ?? '순위표에 기록이 등록되었습니다!'}</span>
                    </div>
                  ) : (
                    <>
                      <label className="field-label record-name-field">
                        <span>순위표 등록 이름</span>
                        <div className="record-submit-row">
                          <input
                            className="text-input"
                            value={recordName}
                            maxLength={16}
                            onChange={(e) => setRecordName(e.target.value)}
                            placeholder="부적절한 이름은 사용하지 마세요"
                            onKeyDown={(e) => {
                              if (
                                e.key === 'Enter' &&
                                !e.nativeEvent.isComposing &&
                                e.keyCode !== 229
                              ) {
                                void handleSubmitLeaderboard('timeattack3')
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={recordSubmitting || !recordName.trim()}
                            onClick={() => void handleSubmitLeaderboard('timeattack3')}
                          >
                            {recordSubmitting ? '등록 중...' : '기록 등록'}
                          </button>
                        </div>
                        <span className="name-warning-hint">
                          비속어나 부적절한 이름은 사용하지 마세요.
                        </span>
                      </label>
                      {recordError && <p className="inline-error">{recordError}</p>}
                    </>
                  )}
                </div>

                <LeaderboardPanel
                  mode="timeattack3"
                  highlightId={recordSubmittedId}
                  refreshKey={leaderboardRefreshKey}
                  forceLocal={recordSource === 'local'}
                />

                <div className="craft-actions">
                  <button type="button" className="btn-primary" onClick={startTimeAttack}>
                    다시 도전하기
                  </button>
                  <button type="button" className="btn-ghost" onClick={goHome}>
                    홈으로
                  </button>
                </div>
              </div>
            ) : (
              <PlayBoard
                puzzle={{
                  id: puzzle.id,
                  mode: puzzle.mode,
                  subject: puzzle.subject,
                  unit: puzzle.unit,
                  title: puzzle.title,
                  tokenLength: puzzle.tokens.length,
                  given: puzzle.given,
                  hint: puzzle.hint,
                }}
                keyGroups={getKeyGroups(puzzle.mode, puzzle.subject)}
                rows={rows}
                disabled={screen === 'timeattack' && taAdvancing}
                deferRevealUntilRoundEnd={screen === 'timeattack'}
                revealedAnswer={{ tokens: puzzle.tokens, explanation: puzzle.explanation }}
                onSubmitGuess={handleSoloGuess}
                onNextPuzzle={screen === 'timeattack' ? undefined : handleNextSoloPuzzle}
                nextLabel={screen === 'challenge' ? '다음 챌린지 문제 →' : '다음 문제 풀기 →'}
                statusBanner={
                  screen === 'timeattack' && taAdvancing
                    ? `${taSolved} / ${TIMEATTACK_TARGET_COUNT} 정답! 다음 문제로 이동합니다...`
                    : null
                }
              />
            )}
          </div>
        )}

        {screen === 'multi' && (
          <MultiplayerHub
            roomApi={roomApi}
            subjects={SUBJECTS}
            initialTab={multiInitialTab}
            generatePuzzle={generatePuzzle}
            getKeyGroups={getKeyGroups}
          />
        )}
      </main>

      {leaderboardModalOpen && (
        <div
          className="modal-backdrop"
          onClick={closeLeaderboardModal}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-card leaderboard-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="modal-close"
              onClick={closeLeaderboardModal}
              aria-label="닫기"
            >
              <X size={20} />
            </button>
            <h2 className="modal-title">싱글플레이 TOP 10 순위표</h2>
            <div className="segmented-tabs" role="tablist" aria-label="순위표 모드 선택">
              <button
                type="button"
                role="tab"
                aria-selected={leaderboardModalTab === 'challenge10m'}
                className={leaderboardModalTab === 'challenge10m' ? 'active' : ''}
                onClick={() => setLeaderboardModalTab('challenge10m')}
              >
                10분 챌린지
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leaderboardModalTab === 'timeattack3'}
                className={leaderboardModalTab === 'timeattack3' ? 'active' : ''}
                onClick={() => setLeaderboardModalTab('timeattack3')}
              >
                3문제 타임어택
              </button>
            </div>
            <LeaderboardPanel
              mode={leaderboardModalTab}
              refreshKey={leaderboardRefreshKey}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={closeLeaderboardModal}
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {helpOpen && (
        <div
          className="modal-backdrop"
          onClick={closeHelpModal}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-card help-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="modal-close"
              onClick={closeHelpModal}
              aria-label="닫기"
            >
              <X size={20} />
            </button>
            <h2 className="modal-title">수식 신호등 게임 방법</h2>
            <ul className="help-list">
              <li>
                <strong>초록 불빛</strong>: 해당 위치에 정확히 일치하는 숫자나 기호입니다.
              </li>
              <li>
                <strong>노랑 불빛</strong>: 정답 수식에 들어 있지만 다른 위치에 있습니다.
              </li>
              <li>
                <strong>빨강 불빛</strong>: 정답 수식에 없거나, 정답에 포함된 개수보다 많이 입력했습니다.
              </li>
              <li>
                <strong>자유 제출</strong>: 제출하는 줄은 계산이 맞지 않아도 됩니다. 초반 1~2줄은
                다양한 숫자나 기호를 탐색하는 데 활용해 보세요.
              </li>
              <li>
                <strong>기록 도전 모드</strong>: 클래식 <code>10분 챌린지</code>(최다 정답)와{' '}
                <code>3문제 타임어택</code>(최단 시간)은 종료 후 이름을 입력해 상위 10명 순위표에
                기록을 남길 수 있습니다.
              </li>
              <li>
                <strong>고등수학 모드</strong>: <code>sin</code>, <code>log</code>, <code>lim</code>,{' '}
                <code>∫</code> 같은 기호가 1칸(토큰)으로 처리되며, 문제 상단에 단원 조건과 칸 수가
                안내됩니다.
              </li>
              <li>
                <strong>고등수학 표기 규칙</strong>: 로그의 밑과 수열의 항 번호는 아래첨자{' '}
                <code>_</code>로 표기하고(예: <code>log_2(8)</code>, <code>a_n</code>), 단항식
                부정적분은 칸 수 제약으로 적분 기호 안의 식 괄호를 생략해 입력합니다.
              </li>
              <li>
                <strong>멀티플레이 턴 진행</strong>: 모든 모드에서 같은 턴이 동시에 시작하고 동시에
                끝납니다. 먼저 제출하면 본인의 신호등 결과는 즉시 확인할 수 있으며, 모든 참가자가
                제출하거나 턴 대기 시간(1분, 2분, 3분, 무제한)이 끝날 때까지 다음 입력은 잠깁니다.
                전원 미제출 시에도 정해진 시간을 모두 쓴 뒤 다음 턴으로 넘어갑니다.
              </li>
              <li>
                <strong>모드별 승리 규칙</strong>: <code>1 vs N</code>은 빠르고 정확하게 맞힌 순서대로
                참가자 수에 따라 순차 점수를 부여하며 마지막 1명이 남으면 라운드가 자동 종료됩니다.
                친구, 조별방, 1:1 출제 대결, 토너먼트는 적은 횟수(턴)로 먼저 맞힌 쪽이 승리하며 같은
                턴에 함께 맞히면 무승부로 재대결합니다.
              </li>
            </ul>
            <button type="button" className="btn-primary" onClick={closeHelpModal}>
              확인
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
