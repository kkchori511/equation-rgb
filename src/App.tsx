import { useCallback, useEffect, useState } from 'react'
import {
  Sparkles,
  Timer,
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
import { AppSignature } from './ui/AppSignature'
import { MultiplayerHub } from './ui/MultiplayerHub'
import { PlayBoard } from './ui/PlayBoard'
import { SignalTile } from './ui/SignalTile'
import { isSoundMuted, setSoundMuted } from './ui/sound'

type Screen = 'home' | 'solo' | 'challenge' | 'multi'

const BEST_CHALLENGE_KEY = 'equation-rgb:best-10m'
const CHALLENGE_DURATION_SEC = 600 // 10 minutes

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
  const [homeSingleMode, setHomeSingleMode] = useState<GameMode>('highschool')
  const [multiInitialTab, setMultiInitialTab] = useState<'create' | 'join'>('create')
  const [muted, setMuted] = useState(() => isSoundMuted())
  const [helpOpen, setHelpOpen] = useState(false)

  // Solo / 10-min challenge state
  const [soloMode, setSoloMode] = useState<GameMode>('classic')
  const [soloSubject, setSoloSubject] = useState<SubjectId>('common-2')
  const [puzzle, setPuzzle] = useState<Puzzle>(() => generateClassicPuzzle())
  const [rows, setRows] = useState<GuessRow[]>([])
  const [revealedAnswer, setRevealedAnswer] = useState(false)

  // 10-min challenge state
  const [challengeLeft, setChallengeLeft] = useState(CHALLENGE_DURATION_SEC)
  const [challengeSolved, setChallengeSolved] = useState(0)
  const [challengeFinished, setChallengeFinished] = useState(false)
  const [bestChallenge, setBestChallenge] = useState(() => loadBestChallenge())

  const roomApi = useRoom()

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
      setSoloMode(mode)
      setSoloSubject(subject)
      setPuzzle(generatePuzzle(mode, subject))
      setRows([])
      setRevealedAnswer(false)
      setScreen('solo')
    },
    [generatePuzzle],
  )

  const startChallenge = useCallback(() => {
    setSoloMode('classic')
    setSoloSubject('all')
    setPuzzle(generateClassicPuzzle())
    setRows([])
    setRevealedAnswer(false)
    setChallengeLeft(CHALLENGE_DURATION_SEC)
    setChallengeSolved(0)
    setChallengeFinished(false)
    setScreen('challenge')
  }, [])

  const openMulti = (initialTab: 'create' | 'join') => {
    setMultiInitialTab(initialTab)
    setScreen('multi')
  }

  // Countdown for 10-min challenge
  useEffect(() => {
    if (screen !== 'challenge' || challengeFinished) return
    const id = window.setInterval(() => {
      setChallengeLeft((prev) => {
        if (prev <= 1) {
          setChallengeFinished(true)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => window.clearInterval(id)
  }, [screen, challengeFinished])

  const handleSoloGuess = useCallback(
    (tokens: string[]) => {
      const signals = evaluateSignals(tokens, puzzle.tokens)
      const solved = isAllGreen(signals)
      const nextRow: GuessRow = {
        tokens,
        signals,
        isSolved: solved,
        submittedAt: Date.now(),
      }
      setRows((prev) => [...prev, nextRow])

      if (solved && screen === 'challenge' && !challengeFinished) {
        setChallengeSolved((n) => {
          const next = n + 1
          saveBestChallenge(next)
          setBestChallenge((b) => Math.max(b, next))
          return next
        })
      }
    },
    [challengeFinished, puzzle.tokens, screen],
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

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setSoundMuted(next)
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <AppSignature />
          {screen !== 'home' && !roomApi.room && (
            <button type="button" className="top-icon-btn" onClick={() => setScreen('home')}>
              ← 홈
            </button>
          )}
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="top-icon-btn"
            onClick={() => setHelpOpen(true)}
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
                  <Sparkles size={14} /> 고등학교 교육과정 수학 포함
                </span>
                <h1 className="hero-title">
                  수식 <span className="hero-title-accent">신호등</span>
                </h1>
                <p className="hero-desc">
                  초록·노랑·빨강 빛으로 숨은 수식을 추리하세요!
                  <br />
                  클래식 9칸 모드부터 고등학교 수학 7개 과목, 반별 대항전 토너먼트와 전자칠판
                  실시간 중계까지 한 곳에서 즐길 수 있습니다.
                </p>

                <div className="hero-sample-row" aria-label="예시 수식 신호">
                  {[
                    { t: '(', s: 'green' as const },
                    { t: 'x', s: 'green' as const },
                    { t: '−', s: 'yellow' as const },
                    { t: '1', s: 'green' as const },
                    { t: ')', s: 'green' as const },
                    { t: '^', s: 'green' as const },
                    { t: '2', s: 'green' as const },
                    { t: '+', s: 'green' as const },
                    { t: 'y', s: 'yellow' as const },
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
              {/* Singleplay Card — Toggle between Classic & High School Math */}
              <div className="home-panel">
                <div className="home-panel-head">
                  <h2>
                    <Play size={20} color="#009b40" /> 싱글플레이
                  </h2>
                  <div className="segmented-tabs segmented-sm" role="tablist" aria-label="싱글플레이 모드 선택">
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
                    <div className="home-btn-row">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => startSolo('classic', 'all')}
                      >
                        <Play size={16} /> 혼자 연습하기
                      </button>
                      <button type="button" className="btn-ghost" onClick={startChallenge}>
                        <Timer size={16} /> 10분 챌린지
                        {bestChallenge > 0 ? ` (최고 ${bestChallenge})` : ''}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="panel-desc">
                      2022 개정 교육과정 7과목({TOTAL_HS_TEMPLATES}유형 ·{' '}
                      {TOTAL_HS_VARIANTS.toLocaleString()}문제)의 교과 수식을 전용 기호 키패드로
                      추리하고, 정답 후 단원 해설을 확인합니다.
                    </p>
                    <div className="home-btn-row">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => startSolo('highschool', 'all')}
                      >
                        <Shuffle size={16} /> 전체 과목 랜덤 시작
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          document
                            .getElementById('hs-subject-panel')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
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
                    <Users size={20} color="#0758ff" /> 멀티플레이 · 반별 대항전
                  </h2>
                  <span className="panel-badge blue">중계 화면 지원</span>
                </div>
                <div className="multi-mode-pills">
                  <span>한 명이 출제 · 전체 동시 풀이</span>
                  <span>반별 대항전 토너먼트</span>
                  <span>친구·조별 방 (2~4명)</span>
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
                  <h2>
                    <BookOpen size={20} color="#b58027" /> 고등수학 과목 선택 (2022 개정 교육과정)
                  </h2>
                  <span className="panel-badge gold">
                    7과목 · {TOTAL_HS_TEMPLATES}유형 · {TOTAL_HS_VARIANTS.toLocaleString()}문제
                  </span>
                </div>
                <p className="panel-desc">
                  과목별 전용 기호 키패드(토큰 1칸)로 원의 방정식, 로그, 미분·적분, 확률·통계, 벡터와
                  이차곡선까지 수업 단원에 맞춰 연습하고 정답 후 교과 해설을 확인합니다.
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
                        <strong>고등학교 전체 랜덤</strong>
                      </div>
                      <span className="subject-chip">전체 통합</span>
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

        {(screen === 'solo' || screen === 'challenge') && (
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
                    <option value="all">고등수학 · 전체 랜덤</option>
                    {SUBJECTS.map((s) => (
                      <option key={s.id} value={s.id}>
                        고등수학 · {s.name}
                      </option>
                    ))}
                  </select>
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

            {revealedAnswer && (
              <div className="reveal-inline-card">
                <strong>정답: {puzzle.tokens.join(' ')}</strong>
                {puzzle.explanation && <span>{puzzle.explanation}</span>}
              </div>
            )}

            {screen === 'challenge' && challengeFinished ? (
              <div className="waiting-room-card">
                <img
                  src="./assets/trophy-glow.svg"
                  alt=""
                  className="champion-trophy-img"
                  style={{ margin: '0 auto' }}
                />
                <h2>10분 챌린지 종료!</h2>
                <p>
                  총 <strong>{challengeSolved}문제</strong>를 맞혔습니다! (최고 기록:{' '}
                  <strong>{bestChallenge}문제</strong>)
                </p>
                <div className="craft-actions">
                  <button type="button" className="btn-primary" onClick={startChallenge}>
                    다시 도전하기
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setScreen('home')}>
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
                revealedAnswer={{ tokens: puzzle.tokens, explanation: puzzle.explanation }}
                onSubmitGuess={handleSoloGuess}
                onNextPuzzle={handleNextSoloPuzzle}
                nextLabel={screen === 'challenge' ? '다음 챌린지 문제 →' : '다음 문제 풀기 →'}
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

      {helpOpen && (
        <div className="modal-backdrop" onClick={() => setHelpOpen(false)} role="dialog" aria-modal="true">
          <div className="modal-card help-modal" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close" onClick={() => setHelpOpen(false)}>
              <X size={20} />
            </button>
            <h2 className="modal-title">수식 신호등 게임 방법</h2>
            <ul className="help-list">
              <li>
                <strong>초록 불빛 (✓)</strong>: 해당 위치에 정확히 일치하는 숫자·기호입니다.
              </li>
              <li>
                <strong>노랑 불빛 (⇄)</strong>: 정답 수식에 들어 있지만 다른 위치에 있습니다.
              </li>
              <li>
                <strong>빨강 불빛 (×)</strong>: 정답 수식에 없거나, 정답에 포함된 개수보다 많이 입력했습니다.
              </li>
              <li>
                <strong>자유 제출</strong>: 제출하는 줄은 계산이 맞지 않아도 됩니다. 초반 1~2줄은 다양한
                숫자·기호를 탐색하는 데 활용해 보세요.
              </li>
              <li>
                <strong>고등수학 모드</strong>: <code>sin</code>, <code>log</code>, <code>lim</code>,{' '}
                <code>∫</code> 같은 기호가 1칸(토큰)으로 처리되며, 문제 상단에 단원 조건과 칸수가
                안내됩니다.
              </li>
              <li>
                <strong>반별 대항전 & 중계 화면</strong>: 방을 만들고 전자칠판에서 같은 방 코드로
                ‘중계자’ 입장하면 학생들의 신호등 진행과 순위표가 실시간 중계됩니다.
              </li>
            </ul>
            <button type="button" className="btn-primary" onClick={() => setHelpOpen(false)}>
              확인
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
