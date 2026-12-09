import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Users,
  Trophy,
  Tv,
  Swords,
  GraduationCap,
  Copy,
  Check,
  Sparkles,
  LogOut,
  ArrowRight,
  Wand2,
  Delete,
  RotateCcw,
} from 'lucide-react'
import { CLASSIC_LENGTH, validateClassicEquation } from '../engine/classic'
import { validateHighSchoolSyntax } from '../engine/highschool'
import type { GameMode, Puzzle, SubjectId, SubjectMeta, TokenKeyGroup } from '../engine/types'
import { generateRoomCode } from '../multiplayer/tournament'
import { getWaitingTurnTargets } from '../multiplayer/turnEngine'
import type { MultiFormat, RoomRole } from '../multiplayer/types'
import type { UseRoomReturn } from '../multiplayer/useRoom'
import { BroadcasterView } from './BroadcasterView'
import { PlayBoard } from './PlayBoard'
import { SignalTile } from './SignalTile'
import { MathToken, getTokenAriaLabel, isRichToken, isWideKeyToken } from './MathToken'
import { VictoryFireworks } from './VictoryFireworks'

interface MultiplayerHubProps {
  roomApi: UseRoomReturn
  subjects: SubjectMeta[]
  initialTab?: 'create' | 'join'
  generatePuzzle: (mode: GameMode, subject: SubjectId, exactLength?: number) => Puzzle
  getKeyGroups: (mode: GameMode, subject: SubjectId) => TokenKeyGroup[]
}

const FORMAT_CARDS: {
  id: MultiFormat
  title: string
  subtitle: string
  icon: typeof GraduationCap
  accent: string
}[] = [
  {
    id: 'classroom',
    title: '1 vs N',
    subtitle: '방장이 직접 출제하거나 과목별 자동 출제로 같은 수식을 풉니다. 1등부터 순차 점수를 매기며 마지막 1명이 남으면 라운드가 종료됩니다.',
    icon: GraduationCap,
    accent: '#009b40',
  },
  {
    id: 'tournament',
    title: '반 대항 토너먼트',
    subtitle: '팀을 입력하면 대진표와 부전승이 자동 생성됩니다. 더 적은 횟수로 맞힌 팀이 승리하며 같은 턴에 맞히면 재대결합니다.',
    icon: Trophy,
    accent: '#d2992c',
  },
  {
    id: 'group',
    title: '친구, 조별방 (2~4명)',
    subtitle: '컴퓨터가 문제를 랜덤으로 출제하면 같은 턴씩 입력해 누가 적은 횟수로 먼저 맞히는지 겨룹니다.',
    icon: Users,
    accent: '#0758ff',
  },
  {
    id: 'duel1v1',
    title: '1:1 출제 대결',
    subtitle: '같은 과목과 칸 수로 상대가 풀 수식을 직접 출제합니다. 적은 횟수로 먼저 맞히면 승리, 같은 턴에 맞히면 재대결합니다.',
    icon: Swords,
    accent: '#e02438',
  },
]

export function MultiplayerHub({
  roomApi,
  subjects,
  initialTab = 'create',
  generatePuzzle,
  getKeyGroups,
}: MultiplayerHubProps) {
  const {
    room,
    myId,
    myRole,
    transportKind,
    joinStatus,
    connecting,
    error,
    myOwnRows,
    myPendingTokens,
    mySubmitting,
    myTurnLocked,
    mySolvedThisTurn,
    clockOffsetMs,
  } = roomApi

  /** Generate a fresh puzzle avoiding an immediate repeat of the previous round's puzzle */
  const generateDistinctPuzzle = (m: GameMode, s: SubjectId, prevId?: string): Puzzle => {
    let candidate = generatePuzzle(m, s)
    for (let i = 0; i < 5 && prevId && candidate.id === prevId; i++) {
      candidate = generatePuzzle(m, s)
    }
    return candidate
  }

  const padSlots = (arr: readonly string[], len: number): string[] =>
    Array.from({ length: len }, (_, i) => arr[i] ?? '')

  const trimTrailingEmpty = (slots: readonly string[]): string[] => {
    let end = slots.length
    while (end > 0 && !slots[end - 1]) end--
    return slots.slice(0, end)
  }

  // Hub setup form state
  const [tab, setTab] = useState<'create' | 'join'>(initialTab)
  const [format, setFormat] = useState<MultiFormat>('classroom')
  const [hostName, setHostName] = useState('')
  const [hostTeam, setHostTeam] = useState('')
  const [mode, setMode] = useState<GameMode>('highschool')
  const [subject, setSubject] = useState<SubjectId>('common-2')
  const [duelTokenLength, setDuelTokenLength] = useState<number>(11)
  const [timeLimitSec, setTimeLimitSec] = useState(120)
  const [totalRounds, setTotalRounds] = useState(5)
  const [bracketText, setBracketText] = useState('1반\n2반\n3반\n4반\n5반\n6반')

  // Join form state
  const [joinCode, setJoinCode] = useState('')
  const [joinName, setJoinName] = useState('')
  const [joinTeam, setJoinTeam] = useState('1반')
  const [joinRole, setJoinRole] = useState<RoomRole>('player')

  // Teacher keypad composer state (classroom mode) — fixed-slot array so user can tap & fill ANY cell freely!
  const [composeTab, setComposeTab] = useState<'auto' | 'custom'>('auto')
  const [customMode, setCustomMode] = useState<GameMode>('highschool')
  const [customSubject, setCustomSubject] = useState<Exclude<SubjectId, 'all'>>('common-2')
  const [customTokens, setCustomTokens] = useState<string[]>(() => new Array<string>(13).fill(''))
  const [customCursor, setCustomCursor] = useState(0)
  const [customGiven, setCustomGiven] = useState('')
  const [customHint, setCustomHint] = useState('')
  const [customExplain, setCustomExplain] = useState('')
  const [composeError, setComposeError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // 1:1 duel crafting state — fixed-slot array so user can tap & fill ANY cell freely!
  const [craftDraft, setCraftDraft] = useState<string[]>([])
  const [craftCursor, setCraftCursor] = useState(0)
  const [craftError, setCraftError] = useState<string | null>(null)
  const [dismissedVictoryKey, setDismissedVictoryKey] = useState<string | null>(null)

  const customPreviewRef = useRef<HTMLDivElement | null>(null)
  const customTileRefs = useRef<(HTMLDivElement | null)[]>([])
  const craftPreviewRef = useRef<HTMLDivElement | null>(null)
  const craftTileRefs = useRef<(HTMLDivElement | null)[]>([])

  const [createError, setCreateError] = useState<string | null>(null)

  // Keep active composer tile horizontally visible without jerking vertical scroll
  useEffect(() => {
    const scroller = customPreviewRef.current
    const el = customTileRefs.current[customCursor]
    if (!scroller || !el) return
    const scRect = scroller.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const pad = 16
    if (elRect.left < scRect.left + pad) {
      scroller.scrollTo({
        left: Math.max(0, scroller.scrollLeft - (scRect.left + pad - elRect.left)),
        behavior: 'smooth',
      })
    } else if (elRect.right > scRect.right - pad) {
      scroller.scrollTo({
        left: scroller.scrollLeft + (elRect.right - (scRect.right - pad)),
        behavior: 'smooth',
      })
    }
  }, [customCursor, customTokens.length])

  useEffect(() => {
    const scroller = craftPreviewRef.current
    const el = craftTileRefs.current[craftCursor]
    if (!scroller || !el) return
    const scRect = scroller.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const pad = 16
    if (elRect.left < scRect.left + pad) {
      scroller.scrollTo({
        left: Math.max(0, scroller.scrollLeft - (scRect.left + pad - elRect.left)),
        behavior: 'smooth',
      })
    } else if (elRect.right > scRect.right - pad) {
      scroller.scrollTo({
        left: scroller.scrollLeft + (elRect.right - (scRect.right - pad)),
        behavior: 'smooth',
      })
    }
  }, [craftCursor, craftDraft.length])

  // Reset 1:1 crafting draft for BOTH players whenever a new crafting session starts (P2-2)
  useEffect(() => {
    if (room?.phase === 'crafting') {
      setCraftDraft([])
      setCraftCursor(0)
      setCraftError(null)
    }
  }, [room?.phase, room?.roundId])

  const handleCreate = async () => {
    setCreateError(null)
    const code = generateRoomCode()
    const initialBracketNames =
      format === 'tournament'
        ? bracketText
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((name) => ({ name }))
        : undefined

    if (format === 'tournament' && (!initialBracketNames || initialBracketNames.length < 2)) {
      setCreateError('토너먼트는 최소 2개 이상의 팀 또는 참가자를 입력해 주세요.')
      return
    }

    // For 1:1 highschool duel, lock both players to the exact same concrete subject & token length
    const resolvedSubject: SubjectId =
      format === 'duel1v1' && mode === 'highschool' && subject === 'all' ? 'common-2' : subject
    const selectedSubMeta = subjects.find((s) => s.id === resolvedSubject)
    const fixedDuelLength =
      format === 'duel1v1'
        ? mode === 'classic'
          ? CLASSIC_LENGTH
          : selectedSubMeta?.availableTokenLengths.includes(duelTokenLength)
            ? duelTokenLength
            : (selectedSubMeta?.recommendedTokenLength ?? 11)
        : undefined

    // Sync classroom custom composer defaults to the newly created room's mode & subject
    setCustomMode(mode)
    if (resolvedSubject !== 'all') {
      setCustomSubject(resolvedSubject)
    }

    await roomApi.createRoom({
      roomCode: code,
      format,
      hostName: hostName.trim() || '방장',
      hostTeam,
      hostAlsoPlays: format === 'group' || format === 'duel1v1',
      settings: {
        mode,
        subject: resolvedSubject,
        timeLimitSec,
        totalRounds,
        ...(fixedDuelLength !== undefined ? { duelTokenLength: fixedDuelLength } : {}),
      },
      initialBracketNames,
    })
  }

  const handleJoin = async () => {
    if (!joinCode.trim()) return
    await roomApi.joinRoom({
      roomCode: joinCode,
      name: joinName || (joinRole === 'broadcaster' ? '전자칠판 중계' : '학생'),
      team: joinRole === 'player' ? joinTeam : '',
      role: joinRole,
    })
  }

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // ignore
    }
  }

  const customKeyGroups = useMemo(
    () => getKeyGroups(customMode, customSubject),
    [customMode, customSubject, getKeyGroups],
  )

  const handleTeacherLaunchRound = () => {
    if (!room) return
    setComposeError(null)

    if (composeTab === 'auto') {
      roomApi.startRound(generateDistinctPuzzle(room.settings.mode, room.settings.subject, room.publicPuzzle?.id))
      return
    }

    // Validate teacher custom puzzle strictly before starting
    if (customMode === 'classic') {
      const slots = padSlots(customTokens, CLASSIC_LENGTH)
      if (slots.some((t) => !t)) {
        setComposeError(`클래식 직접 출제는 ${CLASSIC_LENGTH}칸을 모두 채워야 합니다.`)
        return
      }
      const check = validateClassicEquation(slots)
      if (!check.valid) {
        setComposeError(check.reason ?? `클래식 직접 출제는 성립하는 ${CLASSIC_LENGTH}칸 등식이어야 합니다.`)
        return
      }
      roomApi.startRound({
        id: `teacher-classic-${Date.now()}`,
        mode: 'classic',
        subject: 'all',
        unit: '교사 출제 / 클래식',
        title: '선생님 문제',
        tokens: slots,
        given: customGiven.trim() || undefined,
        hint: customHint.trim() || undefined,
        explanation:
          customExplain.trim() || `선생님이 직접 출제한 수식: ${slots.join(' ')}`,
      })
    } else {
      const trimmed = trimTrailingEmpty(padSlots(customTokens, 13))
      if (trimmed.some((t) => !t)) {
        setComposeError('수식 중간에 비어 있는 칸을 모두 채워 주세요.')
        return
      }
      const syntaxCheck = validateHighSchoolSyntax(trimmed, customSubject)
      if (!syntaxCheck.valid) {
        setComposeError(syntaxCheck.reason ?? '고등수학 수식 문법을 확인해 주세요.')
        return
      }
      const subName = subjects.find((s) => s.id === customSubject)?.name ?? customSubject
      roomApi.startRound({
        id: `teacher-hs-${Date.now()}`,
        mode: 'highschool',
        subject: customSubject,
        unit: `교사 출제 / ${subName}`,
        title: '직접 출제 수식',
        tokens: trimmed,
        given: customGiven.trim() || undefined,
        hint: customHint.trim() || undefined,
        explanation:
          customExplain.trim() || `직접 출제한 ${subName} 수식: ${trimmed.join(' ')}`,
      })
    }

    setCustomTokens(new Array<string>(customMode === 'classic' ? CLASSIC_LENGTH : 13).fill(''))
    setCustomCursor(0)
    setCustomGiven('')
    setCustomHint('')
    setCustomExplain('')
  }

  // Not yet in a room -> Create / Join Hub
  if (!room) {
    return (
      <div className="multi-hub">
        <div className="hub-top-bar">
          <div className="segmented-tabs segmented-full">
            <button
              type="button"
              className={tab === 'create' ? 'active' : ''}
              onClick={() => setTab('create')}
            >
              방 만들기
            </button>
            <button
              type="button"
              className={tab === 'join' ? 'active' : ''}
              onClick={() => setTab('join')}
            >
              코드로 입장
            </button>
          </div>
        </div>

        {tab === 'create' ? (
          <div className="hub-card">
            <h2 className="hub-title">방 설정</h2>
            <div className="format-grid">
              {FORMAT_CARDS.map((fc) => {
                const Icon = fc.icon
                return (
                  <button
                    key={fc.id}
                    type="button"
                    className={`format-card ${format === fc.id ? 'selected' : ''}`}
                    style={{ ['--accent' as string]: fc.accent }}
                    onClick={() => {
                      setFormat(fc.id)
                      if (fc.id === 'duel1v1' && subject === 'all') {
                        setSubject('common-2')
                      }
                    }}
                  >
                    <div className="format-icon">
                      <Icon size={22} />
                    </div>
                    <div className="format-text">
                      <strong>{fc.title}</strong>
                      <span>{fc.subtitle}</span>
                    </div>
                  </button>
                )
              })}
            </div>

            {/* Name + Team row */}
            <div className="hub-form-grid">
              <label className="field-label">
                <span>방장 이름</span>
                <input
                  className="text-input"
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  placeholder="부적절한 이름은 사용하지 마세요"
                />
                <span className="name-warning-hint">비속어나 부적절한 이름은 사용하지 마세요.</span>
              </label>

              {(format === 'group' || format === 'duel1v1') && (
                <label className="field-label">
                  <span>소속 반/팀 (선택)</span>
                  <input
                    className="text-input"
                    value={hostTeam}
                    onChange={(e) => setHostTeam(e.target.value)}
                    placeholder="예: 1반"
                  />
                </label>
              )}
            </div>

            {/* Mode + Time + Rounds boxed button selectors */}
            <div className="hub-option-rows">
              <div className="option-block option-box">
                <span className="option-label">문제 유형</span>
                <div className="pill-btn-group pill-cols-2">
                  <button
                    type="button"
                    className={`pill-choice ${mode === 'classic' ? 'selected' : ''}`}
                    onClick={() => setMode('classic')}
                  >
                    클래식 (9칸)
                  </button>
                  <button
                    type="button"
                    className={`pill-choice ${mode === 'highschool' ? 'selected' : ''}`}
                    onClick={() => setMode('highschool')}
                  >
                    고등수학
                  </button>
                </div>
              </div>

              <div className="option-block option-box">
                <span className="option-label">한 턴 대기 시간</span>
                <div className="pill-btn-group pill-cols-4">
                  {[
                    { sec: 60, label: '1분' },
                    { sec: 120, label: '2분' },
                    { sec: 180, label: '3분' },
                    { sec: 0, label: '무제한' },
                  ].map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      className={`pill-choice ${timeLimitSec === opt.sec ? 'selected' : ''}`}
                      onClick={() => setTimeLimitSec(opt.sec)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {format === 'classroom' && (
                <div className="option-block option-box">
                  <span className="option-label">총 라운드 수</span>
                  <div className="pill-btn-group pill-cols-4">
                    {[3, 5, 7, 10].map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`pill-choice ${totalRounds === r ? 'selected' : ''}`}
                        onClick={() => setTotalRounds(r)}
                      >
                        {r}라운드
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {format === 'duel1v1' && (
                <div className="option-block option-box">
                  <span className="option-label">1:1 고정 칸수 (양쪽 동일)</span>
                  {mode === 'classic' ? (
                    <div className="pill-btn-group">
                      <button type="button" className="pill-choice selected" disabled>
                        9칸 고정 (클래식)
                      </button>
                    </div>
                  ) : (
                    <div className="pill-btn-group pill-cols-5">
                      {(
                        subjects.find((s) => s.id === (subject === 'all' ? 'common-2' : subject))
                          ?.availableTokenLengths ?? [9, 10, 11, 12, 13]
                      ).map((len) => (
                        <button
                          key={len}
                          type="button"
                          className={`pill-choice ${duelTokenLength === len ? 'selected' : ''}`}
                          onClick={() => setDuelTokenLength(len)}
                        >
                          {len}칸
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Visual subject picker buttons matching Home screen */}
            {mode === 'highschool' && (
              <div className="option-block">
                <span className="option-label">고등수학 과목 선택</span>
                <div className="hub-subject-grid">
                  {format !== 'duel1v1' && (
                    <button
                      type="button"
                      className={`hub-sub-btn ${subject === 'all' ? 'selected' : ''}`}
                      style={{
                        ['--sub-color' as string]: '#0758ff',
                        ['--soft-bg' as string]: 'linear-gradient(155deg, #e8f1ff, #eafbf4)',
                      }}
                      onClick={() => setSubject('all')}
                    >
                      <span className="hub-sub-all-dot">랜덤</span>
                      <strong>전체 과목</strong>
                    </button>
                  )}

                  {subjects.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`hub-sub-btn ${subject === s.id ? 'selected' : ''}`}
                      style={{
                        ['--sub-color' as string]: s.color,
                        ['--soft-bg' as string]: s.softBg,
                      }}
                      onClick={() => {
                        setSubject(s.id)
                        setDuelTokenLength(s.recommendedTokenLength)
                      }}
                    >
                      <svg className="hub-sub-emblem" viewBox="0 0 64 64" aria-hidden="true">
                        <use href={`./assets/subjects-emblems.svg?v=2#${s.id}`} />
                      </svg>
                      <strong>{s.name}</strong>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {format === 'tournament' && (
              <label className="field-label">
                <span>참가 팀 또는 학생 이름</span>
                <span className="field-helper">
                  줄바꿈이나 쉼표로 구분하세요. 홀수면 부전승이 자동 배정됩니다.
                </span>
                <textarea
                  className="text-input text-area"
                  rows={4}
                  value={bracketText}
                  onChange={(e) => setBracketText(e.target.value)}
                  placeholder="1반&#10;2반&#10;3반&#10;4반"
                />
              </label>
            )}

            {(createError || error) && <div className="error-banner">{createError ?? error}</div>}

            <button
              type="button"
              className="btn-primary btn-lg"
              disabled={connecting}
              onClick={() => void handleCreate()}
            >
              {connecting ? '방 여는 중…' : '방 만들기'} <ArrowRight size={18} />
            </button>
          </div>
        ) : (
          <div className="hub-card hub-join-card">
            <h2 className="hub-title">방 코드로 입장하기</h2>
            <p className="hub-sub">
              방장이 알려준 4자리 코드를 입력하세요. 전자칠판에 띄우려면{' '}
              <strong>중계 화면</strong>을 선택하세요.
            </p>

            <div className="hub-form-grid">
              <label className="field-label">
                <span>4자리 방 코드</span>
                <input
                  className="text-input code-input"
                  maxLength={4}
                  inputMode="text"
                  autoCapitalize="characters"
                  value={joinCode}
                  onChange={(e) =>
                    setJoinCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4))
                  }
                  placeholder="A7K3"
                />
              </label>

              <label className="field-label">
                <span>이름 (닉네임)</span>
                <input
                  className="text-input"
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder={
                    joinRole === 'broadcaster' ? '전자칠판 중계' : '부적절한 이름은 사용하지 마세요'
                  }
                />
                {joinRole !== 'broadcaster' && (
                  <span className="name-warning-hint">비속어나 부적절한 이름은 사용하지 마세요.</span>
                )}
              </label>

              {joinRole === 'player' && (
                <label className="field-label">
                  <span>반 / 팀명 (반 대항전용)</span>
                  <input
                    className="text-input"
                    value={joinTeam}
                    onChange={(e) => setJoinTeam(e.target.value)}
                    placeholder="예: 1반"
                  />
                </label>
              )}
            </div>

            <div className="option-block">
              <span className="option-label">입장 방식</span>
              <div className="role-picker">
                <button
                  type="button"
                  className={`role-btn ${joinRole === 'player' ? 'selected' : ''}`}
                  onClick={() => setJoinRole('player')}
                >
                  <Users size={20} />
                  <div>
                    <strong>참가자</strong>
                    <span>직접 수식을 풀며 참여</span>
                  </div>
                </button>
                <button
                  type="button"
                  className={`role-btn ${joinRole === 'broadcaster' ? 'selected' : ''}`}
                  onClick={() => setJoinRole('broadcaster')}
                >
                  <Tv size={20} />
                  <div>
                    <strong>중계 화면</strong>
                    <span>풀이 현황과 순위, 대진표 보기</span>
                  </div>
                </button>
              </div>
            </div>

            {joinStatus === 'joining' && (
              <div className="wait-pulse">방 호스트와 연결을 확인하고 있습니다…</div>
            )}
            {(createError || error) && <div className="error-banner">{createError ?? error}</div>}

            <button
              type="button"
              className="btn-primary btn-lg"
              disabled={connecting || joinCode.trim().length !== 4}
              onClick={() => void handleJoin()}
            >
              {connecting ? '입장 확인 중…' : '입장하기'} <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
    )
  }

  // Inside an active room!
  const isHost = room.hostId === myId
  const me = room.players[myId]
  const isTournamentSpectator =
    room.format === 'tournament' &&
    myRole === 'player' &&
    !room.activeParticipantIds.includes(myId)

  const showBroadcasterScreen =
    myRole === 'broadcaster' || (isHost && me?.role === 'host') || isTournamentSpectator

  const activePublicPuzzle =
    room.format === 'duel1v1'
      ? room.duelPublicPuzzles[myId] ?? room.publicPuzzle
      : room.publicPuzzle

  const activeRevealedAnswer =
    room.format === 'duel1v1'
      ? room.duelRevealedAnswers[myId] ?? room.revealedAnswer
      : room.revealedAnswer

  const activeKeyGroups = activePublicPuzzle
    ? getKeyGroups(activePublicPuzzle.mode, activePublicPuzzle.subject)
    : getKeyGroups(room.settings.mode, room.settings.subject)

  const duelCraftMode = room.settings.mode
  const duelCraftSubject: SubjectId =
    duelCraftMode === 'highschool' && room.settings.subject === 'all'
      ? 'common-2'
      : room.settings.subject
  const duelFixedLen =
    duelCraftMode === 'classic' ? CLASSIC_LENGTH : (room.settings.duelTokenLength ?? 11)
  const duelCraftKeyGroups = getKeyGroups(duelCraftMode, duelCraftSubject)

  const transportLabel =
    transportKind === 'firebase-rtdb'
      ? 'Firebase 실시간 연결'
      : transportKind === 'lan-ws'
        ? '학교 Wi-Fi 릴레이 (호스트 전용 라우팅)'
        : '브라우저 다중 탭 시연 (단일 기기 데모, 비공개 미보장)'

  return (
    <div className="room-screen">
      <div className="room-strip">
        <div className="room-strip-left">
          <button type="button" className="room-code-pill" onClick={() => void copyCode(room.roomCode)}>
            방 코드 <strong>{room.roomCode}</strong>
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <span className="transport-mini-badge">{transportLabel}</span>
        </div>

        <button type="button" className="btn-ghost btn-sm" onClick={roomApi.leaveRoom}>
          <LogOut size={15} /> 방 나가기
        </button>
      </div>

      {/* Host Teacher Composer for Classroom Mode (Auto vs Interactive Keypad Builder) */}
      {isHost &&
        room.format === 'classroom' &&
        (room.phase === 'lobby' || room.phase === 'round-result' || room.phase === 'finished') && (
          <div className="teacher-composer">
            <div className="composer-head">
              <div className="composer-title">
                <Sparkles size={16} /> 문제 출제 패널
              </div>
              <div className="segmented-tabs segmented-sm">
                <button
                  type="button"
                  className={composeTab === 'auto' ? 'active' : ''}
                  onClick={() => {
                    setComposeTab('auto')
                    setComposeError(null)
                  }}
                >
                  자동 출제
                </button>
                <button
                  type="button"
                  className={composeTab === 'custom' ? 'active' : ''}
                  onClick={() => {
                    setComposeTab('custom')
                    setComposeError(null)
                  }}
                >
                  직접 출제 (키패드)
                </button>
              </div>
            </div>

            {composeTab === 'auto' ? (
              <div className="composer-auto-bar">
                <span>
                  현재 설정:{' '}
                  <strong>
                    {room.settings.mode === 'classic'
                      ? '클래식 9칸'
                      : room.settings.subject === 'all'
                        ? '고등수학 전체 과목'
                        : subjects.find((s) => s.id === room.settings.subject)?.name}
                  </strong>, 한 턴 대기{' '}
                  {room.settings.timeLimitSec > 0
                    ? `${Math.round(room.settings.timeLimitSec / 60)}분`
                    : '무제한'}
                </span>
                <button type="button" className="btn-primary" onClick={handleTeacherLaunchRound}>
                  자동 출제로 라운드 시작
                </button>
              </div>
            ) : (
              (() => {
                const customMaxLen = customMode === 'classic' ? CLASSIC_LENGTH : 13
                const customSlots = padSlots(customTokens, customMaxLen)
                const customFilledCount = customSlots.filter(Boolean).length
                const customClassicLive =
                  customMode === 'classic'
                    ? customFilledCount === CLASSIC_LENGTH
                      ? validateClassicEquation(customSlots)
                      : null
                    : null
                return (
                  <div className="composer-custom-body">
                    <div className="forfeit-warning-box" role="note">
                      <strong>⚠️ 출제 규칙 안내:</strong>{' '}
                      {customMode === 'classic'
                        ? '양변의 값이 같은 9칸 등식을 입력하세요(실시간 자동 검증). '
                        : '선택한 과목 기호로 9~13칸 수식을 입력하세요. 어느 칸이든 눌러 바로 입력할 수 있습니다. '}
                      수학적으로 성립하지 않는 식을 출제하면 <strong>당신은 무조건 몰수패</strong>를
                      당하게 됩니다.
                    </div>

                    <div className="composer-mode-row">
                      <select
                        className="text-input subject-quick-select"
                        value={customMode}
                        onChange={(e) => {
                          const nextMode = e.target.value as GameMode
                          setCustomMode(nextMode)
                          setCustomTokens(
                            new Array<string>(nextMode === 'classic' ? CLASSIC_LENGTH : 13).fill(''),
                          )
                          setCustomCursor(0)
                          setComposeError(null)
                        }}
                      >
                        <option value="classic">클래식 (9칸 등식 자동 검증)</option>
                        <option value="highschool">고등수학 (9~13칸 자유 입력)</option>
                      </select>

                      {customMode === 'highschool' && (
                        <select
                          className="text-input subject-quick-select"
                          value={customSubject}
                          onChange={(e) => {
                            setCustomSubject(e.target.value as Exclude<SubjectId, 'all'>)
                            setCustomTokens(new Array<string>(13).fill(''))
                            setCustomCursor(0)
                            setComposeError(null)
                          }}
                        >
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      )}

                      <span className="meta-pill meta-len">
                        입력 {customFilledCount}/{customMaxLen}칸 (
                        {customMode === 'classic' ? '9칸 고정' : '9~13칸 필수'})
                      </span>

                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => {
                          const sample = generatePuzzle(customMode, customSubject)
                          setCustomTokens(padSlots(sample.tokens, customMaxLen))
                          setCustomCursor(Math.min(sample.tokens.length, customMaxLen - 1))
                          setCustomGiven(sample.given ?? '')
                          setCustomHint(sample.hint ?? '')
                          setCustomExplain(sample.explanation ?? '')
                          setComposeError(null)
                        }}
                      >
                        <Wand2 size={14} /> 예시 자동 채우기
                      </button>
                    </div>

                    {customMode === 'classic' && (
                      <div
                        className={`classic-live-check ${
                          customClassicLive === null
                            ? 'pending'
                            : customClassicLive.valid
                              ? 'valid'
                              : 'invalid'
                        }`}
                        role="status"
                      >
                        {customClassicLive === null
                          ? `클래식 자동 검증: 9칸 중 ${customFilledCount}칸 입력됨 (원하는 칸을 눌러 채우면 등식 성립 여부를 자동 판정합니다)`
                          : customClassicLive.valid
                            ? `✓ 올바른 등식입니다${customClassicLive.valueLabel !== undefined ? ` (양변 계산값 = ${customClassicLive.valueLabel})` : ''}`
                            : `✕ ${customClassicLive.reason ?? '올바른 등식이 아닙니다.'}`}
                      </div>
                    )}

                    {/* Live assembled token preview — tap ANY tile (0..max-1) to place cursor freely */}
                    <div ref={customPreviewRef} className="composer-preview-scroll">
                      <div
                        className={`composer-preview-row ${customMaxLen >= 11 ? 'composer-preview-dense' : ''}`}
                        style={{ ['--cols' as string]: customMaxLen }}
                      >
                        {customSlots.map((tok, i) => (
                          <div
                            key={i}
                            className="preview-tile-slot"
                            ref={(el) => {
                              customTileRefs.current[i] = el
                            }}
                          >
                            <SignalTile
                              index={i}
                              token={tok}
                              active={i === customCursor}
                              onClick={() => setCustomCursor(i)}
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Exact subject keypad for zero-typo token assembly */}
                    <div className="composer-keypad">
                      {customKeyGroups.map((grp) => (
                        <div key={grp.label} className="keypad-group">
                          <div className="keypad-group-label">{grp.label}</div>
                          <div className={`keypad-row ${grp.tokens.length === 7 ? 'keypad-row-7' : ''}`}>
                            {grp.tokens.map((tok) => (
                              <button
                                key={tok}
                                type="button"
                                className={`key-btn ${isWideKeyToken(tok) ? 'key-wide' : ''} ${isRichToken(tok) ? 'key-rich' : ''}`}
                                aria-label={getTokenAriaLabel(tok)}
                                onClick={() => {
                                  const next = padSlots(customTokens, customMaxLen)
                                  const idx = Math.max(0, Math.min(customCursor, customMaxLen - 1))
                                  next[idx] = tok
                                  setCustomTokens(next)
                                  setCustomCursor(Math.min(idx + 1, customMaxLen - 1))
                                  setComposeError(null)
                                }}
                              >
                                <MathToken token={tok} />
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="composer-keypad-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => {
                            setCustomTokens(new Array<string>(customMaxLen).fill(''))
                            setCustomCursor(0)
                            setComposeError(null)
                          }}
                        >
                          <RotateCcw size={14} /> 비우기
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => {
                            const next = padSlots(customTokens, customMaxLen)
                            const idx = Math.max(0, Math.min(customCursor, customMaxLen - 1))
                            if (next[idx]) {
                              next[idx] = ''
                              setCustomTokens(next)
                            } else if (idx > 0) {
                              next[idx - 1] = ''
                              setCustomTokens(next)
                              setCustomCursor(idx - 1)
                            }
                            setComposeError(null)
                          }}
                        >
                          <Delete size={14} /> 지우기
                        </button>
                      </div>
                    </div>

                    <div className="composer-meta-inputs">
                      <label className="field-label">
                        <span>학생용 조건 (선택)</span>
                        <input
                          className="text-input"
                          value={customGiven}
                          onChange={(e) => setCustomGiven(e.target.value)}
                          placeholder="예: 중심이 (1,0)인 원의 방정식"
                        />
                      </label>
                      <label className="field-label">
                        <span>단원 힌트 (선택)</span>
                        <input
                          className="text-input"
                          value={customHint}
                          onChange={(e) => setCustomHint(e.target.value)}
                          placeholder="예: 원의 방정식 공식을 떠올려 보세요"
                        />
                      </label>
                      <label className="field-label">
                        <span>정답 후 해설 (선택)</span>
                        <input
                          className="text-input"
                          value={customExplain}
                          onChange={(e) => setCustomExplain(e.target.value)}
                          placeholder="예: 반지름이 3이므로 우변은 9입니다"
                        />
                      </label>
                    </div>

                    {composeError && <div className="error-banner">{composeError}</div>}

                    <button type="button" className="btn-primary" onClick={handleTeacherLaunchRound}>
                      직접 출제하고 라운드 시작 ({customFilledCount}칸)
                    </button>
                  </div>
                )
              })()
            )}
          </div>
        )}

      {/* Broadcaster / Teacher Host / Tournament Waiting Spectator View */}
      {showBroadcasterScreen ? (
        <>
          {isTournamentSpectator && (
            <div className="status-banner">
              현재 다른 경기 진행 중입니다 — 대기하는 동안 중계 화면으로 관전할 수 있습니다.
            </div>
          )}
          <BroadcasterView
            room={room}
            isHost={isHost}
            clockOffsetMs={clockOffsetMs}
            onToggleReveal={roomApi.toggleBroadcasterReveal}
            onStartNextRound={handleTeacherLaunchRound}
            onForceRevealTurn={roomApi.forceRevealTurn}
            onEndRound={roomApi.endRound}
            onAssignSlot={roomApi.assignTournamentSlot}
            onStartMatch={(matchId) =>
              roomApi.startTournamentMatch(
                matchId,
                generateDistinctPuzzle(room.settings.mode, room.settings.subject, room.publicPuzzle?.id),
              )
            }
            onForceWinner={roomApi.forceMatchWinner}
            onRematch={(matchId) =>
              roomApi.rematchTournamentMatch(
                matchId,
                generateDistinctPuzzle(room.settings.mode, room.settings.subject, room.publicPuzzle?.id),
              )
            }
          />
        </>
      ) : room.format === 'duel1v1' && room.phase === 'crafting' ? (
        !room.activeParticipantIds.includes(myId) ? (
          <div className="waiting-room-card">
            <h2>1:1 출제 대결 관전 대기</h2>
            <p>
              현재 두 참가자가 1:1 출제 대결을 준비하고 있습니다. 대결이 끝나면 다음 판에 참여할 수
              있습니다.
            </p>
          </div>
        ) : (
        /* 1:1 Fair Custom Equation Crafting Phase — Free-slot input + live Classic validation */
        (() => {
          const craftSlots = padSlots(craftDraft, duelFixedLen)
          const craftFilledCount = craftSlots.filter(Boolean).length
          const craftClassicLive =
            duelCraftMode === 'classic'
              ? craftFilledCount === CLASSIC_LENGTH
                ? validateClassicEquation(craftSlots)
                : null
              : null

          return (
        <div className="craft-panel">
          <div className="live-peers-bar">
            <div className="live-peers-list">
              {room.activeParticipantIds.map((pid) => {
                const p = room.players[pid]
                if (!p) return null
                return (
                  <span
                    key={pid}
                    className={`peer-pill ${p.craftedReady ? 'submitted' : ''} ${pid === myId ? 'me' : ''}`}
                  >
                    <strong>{p.name}</strong>
                    <span>
                      {!p.connected ? '오프라인' : p.craftedReady ? '출제 완료' : '출제 중'}
                    </span>
                  </span>
                )
              })}
            </div>
            {isHost && (
              <button type="button" className="btn-ghost btn-sm" onClick={roomApi.returnToLobby}>
                대기실로 돌아가기
              </button>
            )}
          </div>
          <h2>
            <span className="banner-sentence">상대에게 출제할 수식 만들기</span>{' '}
            <span className="banner-sentence">
              (
              {duelCraftMode === 'classic'
                ? `클래식 ${duelFixedLen}칸`
                : `${subjects.find((s) => s.id === duelCraftSubject)?.name ?? '고등수학'} ${duelFixedLen}칸`}
              )
            </span>
          </h2>
          <p>
            두 참가자 모두{' '}
            <strong>
              {duelCraftMode === 'classic'
                ? '클래식'
                : subjects.find((s) => s.id === duelCraftSubject)?.name}{' '}
              수식을 정확히 {duelFixedLen}칸
            </strong>
            으로 만들어 출제합니다. 어느 칸이든 눌러 원하는 위치부터 자유롭게 입력할 수 있습니다.
          </p>

          <div className="forfeit-warning-box" role="note">
            <strong>⚠️ 출제 주의:</strong>{' '}
            {duelCraftMode === 'classic'
              ? '양변의 값이 같은 9칸 등식을 입력하세요(실시간 자동 검증). '
              : '과목 기호로 성립하는 수식을 입력하세요(문법 자동 검증, 수학적 성립 여부는 라운드 종료 후 공개된 정답으로 확인). '}
            수학적으로 성립하지 않는 식을 출제하면{' '}
            <strong>당신은 무조건 몰수패</strong>를 당하게 됩니다. 반드시 성립하는 식만 출제하세요!
          </div>

          {duelCraftMode === 'classic' && (
            <div
              className={`classic-live-check ${
                craftClassicLive === null
                  ? 'pending'
                  : craftClassicLive.valid
                    ? 'valid'
                    : 'invalid'
              }`}
              role="status"
            >
              {craftClassicLive === null
                ? `클래식 자동 검증: 9칸 중 ${craftFilledCount}칸 입력됨 (9칸을 모두 채우면 등식 성립 여부를 즉시 검증합니다)`
                : craftClassicLive.valid
                  ? `✓ 올바른 등식입니다${craftClassicLive.valueLabel !== undefined ? ` (양변 계산값 = ${craftClassicLive.valueLabel})` : ''}`
                  : `✕ ${craftClassicLive.reason ?? '올바른 등식이 아닙니다.'}`}
            </div>
          )}

          <div ref={craftPreviewRef} className="composer-preview-scroll">
            <div
              className={`composer-preview-row ${duelFixedLen >= 11 ? 'composer-preview-dense' : ''}`}
              style={{ ['--cols' as string]: duelFixedLen }}
            >
              {craftSlots.map((tok, i) => (
                <div
                  key={i}
                  className="preview-tile-slot"
                  ref={(el) => {
                    craftTileRefs.current[i] = el
                  }}
                >
                  <SignalTile
                    index={i}
                    token={tok}
                    active={!me?.craftedReady && i === craftCursor}
                    onClick={me?.craftedReady ? undefined : () => setCraftCursor(i)}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="composer-keypad">
            {duelCraftKeyGroups.map((g) => (
              <div key={g.label} className="keypad-group">
                <div className="keypad-group-label">{g.label}</div>
                <div className={`keypad-row ${g.tokens.length === 7 ? 'keypad-row-7' : ''}`}>
                  {g.tokens.map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      disabled={Boolean(me?.craftedReady)}
                      className={`key-btn ${isWideKeyToken(tok) ? 'key-wide' : ''} ${isRichToken(tok) ? 'key-rich' : ''}`}
                      aria-label={getTokenAriaLabel(tok)}
                      onClick={() => {
                        if (me?.craftedReady) return
                        setCraftError(null)
                        const next = padSlots(craftDraft, duelFixedLen)
                        const idx = Math.max(0, Math.min(craftCursor, duelFixedLen - 1))
                        next[idx] = tok
                        setCraftDraft(next)
                        setCraftCursor(Math.min(idx + 1, duelFixedLen - 1))
                      }}
                    >
                      <MathToken token={tok} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {craftError && <div className="error-banner">{craftError}</div>}

          <div className="craft-actions">
            <button
              type="button"
              className="btn-ghost"
              disabled={Boolean(me?.craftedReady)}
              onClick={() => {
                if (me?.craftedReady) return
                const auto = generatePuzzle(duelCraftMode, duelCraftSubject, duelFixedLen)
                setCraftDraft(padSlots(auto.tokens, duelFixedLen))
                setCraftCursor(duelFixedLen - 1)
                setCraftError(null)
              }}
            >
              <Wand2 size={16} /> 자동 수식 채우기 ({duelFixedLen}칸)
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={Boolean(me?.craftedReady)}
              onClick={() => {
                if (me?.craftedReady) return
                const next = padSlots(craftDraft, duelFixedLen)
                const idx = Math.max(0, Math.min(craftCursor, duelFixedLen - 1))
                if (next[idx]) {
                  next[idx] = ''
                  setCraftDraft(next)
                } else if (idx > 0) {
                  next[idx - 1] = ''
                  setCraftDraft(next)
                  setCraftCursor(idx - 1)
                }
                setCraftError(null)
              }}
            >
              지우기
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={me?.craftedReady}
              onClick={() => {
                if (craftSlots.some((t) => !t)) {
                  setCraftError(`모든 ${duelFixedLen}칸을 채워 주세요.`)
                  return
                }
                if (duelCraftMode === 'classic') {
                  const check = validateClassicEquation(craftSlots)
                  if (!check.valid) {
                    setCraftError(check.reason ?? `올바른 ${duelFixedLen}칸 등식을 입력해 주세요.`)
                    return
                  }
                } else {
                  const hsSubject = duelCraftSubject === 'all' ? 'common-2' : duelCraftSubject
                  const check = validateHighSchoolSyntax(craftSlots, hsSubject, duelFixedLen)
                  if (!check.valid) {
                    setCraftError(
                      check.reason ?? `공평한 1:1 대결을 위해 올바른 ${duelFixedLen}칸 수식을 입력해 주세요.`,
                    )
                    return
                  }
                }
                roomApi.submitCraftedPuzzle(craftSlots, duelCraftMode, duelCraftSubject)
              }}
            >
              {me?.craftedReady
                ? '상대 출제 대기 중…'
                : `출제 완료 (${craftFilledCount}/${duelFixedLen}칸)`}
            </button>
          </div>
        </div>
          )
        })()
        )
      ) : room.phase === 'lobby' ? (
        <div className="waiting-room-card">
          <div className="waiting-room-head">
            <h2>대기실</h2>
            <span className="room-code-pill">
              방 코드 <strong>{room.roomCode}</strong>
            </span>
          </div>
          <p>
            참가자{' '}
            <strong>
              {
                Object.values(room.players).filter((p) => p.role === 'player' && !p.isSeedSlot)
                  .length
              }
              명
            </strong>{' '}
            입장 완료
          </p>
          <div className="waiting-chips">
            {Object.values(room.players)
              .filter((p) => p.role === 'player' && !p.isSeedSlot)
              .map((p) => (
                <span key={p.playerId} className="player-chip">
                  {p.team ? `[${p.team}] ` : ''}
                  {p.name}
                </span>
              ))}
          </div>
          {isHost ? (
            (() => {
              const joinedCount = Object.values(room.players).filter(
                (p) => p.role === 'player' && !p.isSeedSlot && !p.left,
              ).length
              const needMoreForDuel = room.format === 'duel1v1' && joinedCount < 2
              const needMoreForGroup = room.format === 'group' && joinedCount < 2
              return (
                <>
                  {needMoreForDuel && (
                    <div className="wait-pulse">
                      1:1 출제 대결은 상대방 1명이 더 입장하면 시작할 수 있습니다. (현재 {joinedCount}/2명)
                    </div>
                  )}
                  {needMoreForGroup && (
                    <div className="wait-pulse">
                      친구, 조별방은 2~4명이 모이면 시작할 수 있습니다. (현재 {joinedCount}/4명)
                    </div>
                  )}
                  <button
                    type="button"
                    className="btn-primary btn-lg"
                    disabled={needMoreForDuel || needMoreForGroup}
                    onClick={() => {
                      if (room.format === 'duel1v1') {
                        setCraftDraft([])
                        setCraftCursor(0)
                        roomApi.startDuelCrafting()
                      } else {
                        roomApi.startRound(
                          generateDistinctPuzzle(room.settings.mode, room.settings.subject, room.publicPuzzle?.id),
                        )
                      }
                    }}
                  >
                    {room.format === 'duel1v1'
                      ? '출제 시작'
                      : room.format === 'group'
                        ? '랜덤 문제로 시작'
                        : '라운드 시작'}
                  </button>
                </>
              )
            })()
          ) : (
            <div className="wait-pulse">방장이 시작할 때까지 기다려 주세요…</div>
          )}
        </div>
      ) : activePublicPuzzle ? (
        <div className="multi-player-stage">
          {(() => {
            // Trigger fireworks on player screen when player wins / takes 1st / wins tournament!
            let winBanner: {
              key: string
              badge: string
              title: string
              subtitle: string
              isGrand: boolean
            } | null = null

            if ((room.phase === 'finished' || room.phase === 'round-result') && room.roundOutcome === 'win') {
              const allPlayers = Object.values(room.players).filter(
                (p) => p.role === 'player' && !p.isSeedSlot,
              )
              const top = [...allPlayers].sort((a, b) => b.totalScore - a.totalScore)[0]
              const winnerId = room.roundWinnerIds?.[0]
              const roundFirst =
                (winnerId ? room.players[winnerId] : null) ??
                allPlayers.find((p) => p.solveRank === 1)

              if (room.format === 'tournament' && room.bracket?.championId) {
                const champSlot = room.players[room.bracket.championId]
                const isMeChamp = champSlot?.assignedPlayerId === myId
                winBanner = {
                  key: `p-champ-${room.roundId}-${room.bracket.championId}`,
                  badge: '토너먼트 우승',
                  title: isMeChamp ? '최종 우승했습니다!' : `${champSlot?.name ?? '우승자'} 최종 우승!`,
                  subtitle: '토너먼트 최종 우승을 축하합니다!',
                  isGrand: true,
                }
              } else if (room.phase === 'finished' && top && top.totalScore > 0) {
                const isMe = top.playerId === myId
                winBanner = {
                  key: `p-fin-${room.roundId}-${top.playerId}`,
                  badge: '최종 우승',
                  title: isMe ? '최종 우승했습니다!' : `${top.name} 최종 우승!`,
                  subtitle: `최종 점수 ${top.totalScore.toLocaleString()}점`,
                  isGrand: true,
                }
              } else if (roundFirst) {
                const isMe = roundFirst.playerId === myId
                winBanner = {
                  key: `p-win-${room.roundId}-${roundFirst.playerId}`,
                  badge: room.format === 'classroom' ? '라운드 1위' : '라운드 승리',
                  title: isMe ? '승리했습니다!' : `${roundFirst.name} 승리!`,
                  subtitle:
                    roundFirst.rows.length > 0
                      ? `${roundFirst.rows.length}회 만에 정답 (+${roundFirst.roundScore.toLocaleString()}점)`
                      : '경기 승리가 확정되었습니다!',
                  isGrand: false,
                }
              }
            }

            return winBanner && dismissedVictoryKey !== winBanner.key ? (
              <VictoryFireworks
                eventKey={winBanner.key}
                badge={winBanner.badge}
                title={winBanner.title}
                subtitle={winBanner.subtitle}
                isGrandChampion={winBanner.isGrand}
                onDismiss={() => setDismissedVictoryKey(winBanner!.key)}
              />
            ) : null
          })()}

          {/* Unified Turn Status Bar across ALL 4 modes + Opponent's Most Recent Completed Turn Answer (tokens + colors) */}
          {(() => {
            const waitingUnsolved = getWaitingTurnTargets(room)
            const submittedCount = waitingUnsolved.filter((p) =>
              room.turnSubmittedIds.includes(p.playerId),
            ).length
            const targetSet = new Set(room.turnTargetIds)
            const activeList = (
              room.activeParticipantIds.length > 0
                ? room.activeParticipantIds
                    .map((id) => room.players[id])
                    .filter((p): p is NonNullable<typeof p> => Boolean(p && p.role === 'player' && !p.isSeedSlot))
                : Object.values(room.players).filter((p) => p.role === 'player' && !p.isSeedSlot)
            ).sort((a, b) => {
              // In 1 vs N, surface current-turn targets ahead of left/spectating players (P2-3)
              const aInTarget = targetSet.has(a.playerId) && !a.left ? 1 : 0
              const bInTarget = targetSet.has(b.playerId) && !b.left ? 1 : 0
              if (aInTarget !== bInTarget) return bInTarget - aInTarget
              return b.totalScore - a.totalScore
            })

            // Show opponent recent answer panel ONLY while playing (so mobile answer reveal stays at top on round end — P2-4)
            const showOpponentRecent = room.format !== 'classroom' && room.phase === 'playing'
            const opponents = showOpponentRecent
              ? activeList.filter((p) => p.playerId !== myId && !p.left)
              : []

            return (
              <>
                <div className="live-peers-bar">
                  <div className="live-peers-list">
                    {room.phase === 'playing' && (
                      <span className="peer-pill turn-pill">
                        <strong>{room.turn}턴 동시 진행</strong>
                        <span>
                          {submittedCount}/{waitingUnsolved.length}명 제출
                        </span>
                      </span>
                    )}
                    {(room.format === 'classroom' ? activeList.slice(0, 6) : activeList).map((p) => {
                      const showSolvedPill = Boolean(p.solvedAt)
                      const submittedThisTurn =
                        room.phase === 'playing' &&
                        !showSolvedPill &&
                        !p.left &&
                        room.turnSubmittedIds.includes(p.playerId)
                      const waitingNextTurn =
                        room.phase === 'playing' &&
                        !showSolvedPill &&
                        !p.left &&
                        room.turnTargetIds.length > 0 &&
                        !targetSet.has(p.playerId)
                      const statusLabel = p.left
                        ? '퇴장'
                        : showSolvedPill
                          ? `정답(${p.rows.length}회)`
                          : submittedThisTurn
                            ? '제출 완료'
                            : waitingNextTurn
                              ? '다음 턴 합류'
                              : room.phase === 'playing'
                                ? p.connected
                                  ? '입력 중'
                                  : '오프라인'
                                : `${p.rows.length}회`
                      return (
                        <span
                          key={p.playerId}
                          className={`peer-pill ${showSolvedPill ? 'solved' : ''} ${submittedThisTurn ? 'submitted' : ''} ${p.playerId === myId ? 'me' : ''}`}
                        >
                          <strong>{p.name}</strong>
                          <span>
                            {statusLabel}, {p.totalScore.toLocaleString()}점
                          </span>
                        </span>
                      )
                    })}
                  </div>
                  {isHost &&
                    (room.format === 'group' || room.format === 'duel1v1') &&
                    room.phase === 'playing' && (
                      <div className="live-peers-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={roomApi.forceRevealTurn}
                        >
                          현재 턴 마감
                        </button>
                        <button type="button" className="btn-warn btn-sm" onClick={roomApi.endRound}>
                          라운드 마감
                        </button>
                      </div>
                    )}
                </div>

                {showOpponentRecent && opponents.length > 0 && (
                  <div className="opponent-recent-bar" aria-label="상대방 직전 턴 최근 답">
                    {opponents.map((opp) => {
                      const completedRows = opp.rows.filter(
                        (r) => r.turn !== undefined && r.turn < room.turn,
                      )
                      const privateLatest = roomApi.privateOpponentRows[opp.playerId]
                      const latestRow =
                        room.format === 'group'
                          ? privateLatest ?? completedRows[completedRows.length - 1]
                          : completedRows[completedRows.length - 1]
                      return (
                        <div key={opp.playerId} className="opponent-recent-item">
                          <div className="opponent-recent-head">
                            <strong>{opp.name} 최근 답</strong>
                            <span>
                              {latestRow
                                ? `${latestRow.turn ?? completedRows.length}턴 제출`
                                : room.turn <= 1
                                  ? '1턴 종료 후 표시'
                                  : '이전 턴 제출 없음'}
                            </span>
                          </div>
                          {latestRow ? (
                            <div
                              className={`opponent-recent-tiles ${latestRow.signals.length >= 11 ? 'signal-grid-dense' : ''}`}
                              style={{ ['--cols' as string]: latestRow.signals.length }}
                            >
                              {latestRow.signals.map((sig, idx) => (
                                <SignalTile
                                  key={idx}
                                  index={idx}
                                  token={latestRow.tokens?.[idx]}
                                  signal={sig}
                                  compact
                                  hiddenToken={!latestRow.tokens}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="opponent-recent-empty">
                              {room.turnSubmittedIds.includes(opp.playerId)
                                ? `${room.turn}턴 제출 완료 (턴 마감 후 공개)`
                                : `${room.turn}턴 입력 대기 중…`}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </>
            )
          })()}

          {(() => {
            const waitingUnsolved = getWaitingTurnTargets(room)
            const submittedCount = waitingUnsolved.filter((p) =>
              room.turnSubmittedIds.includes(p.playerId),
            ).length
            const waitingForNextRound =
              room.phase === 'playing' &&
              Boolean(me && !me.solvedAt) &&
              room.activeParticipantIds.length > 0 &&
              !room.activeParticipantIds.includes(myId)
            const waitingForNextTurn =
              room.phase === 'playing' &&
              Boolean(me && !me.solvedAt) &&
              !waitingForNextRound &&
              room.turnTargetIds.length > 0 &&
              !room.turnTargetIds.includes(myId)
            const solvedWaitingTurnClose =
              room.phase === 'playing' && (Boolean(me?.solvedAt) || mySolvedThisTurn)
            const isDrawResult =
              (room.phase === 'round-result' || room.phase === 'finished') &&
              room.roundOutcome === 'draw'
            const isRoundOver = room.phase === 'round-result' || room.phase === 'finished'
            const winnerIds = room.roundWinnerIds ?? []
            const iWonRound = isRoundOver && room.roundOutcome === 'win' && winnerIds.includes(myId)
            const tiedNames = winnerIds
              .map((id) => room.players[id]?.name ?? id)
              .join(', ')
            const unlimitedHint =
              room.settings.timeLimitSec === 0
                ? ' (무제한 모드: 방장이 현재 턴 마감으로 넘길 수 있습니다)'
                : ''
            // Priority: submitting > solved waiting > locked > submissionNotice (never masked by timeout banner! P2-1) > waiting next round/turn > timeout notice
            const waitingBanner = mySubmitting
              ? `${room.turn}턴 제출 전송 중… 호스트 응답을 확인하고 있습니다.`
              : solvedWaitingTurnClose
                ? room.format === 'classroom'
                  ? me?.solvedAt
                    ? `정답입니다! (${me.solveRank}등, +${me.roundScore}점) 다른 참가자들의 풀이를 기다리는 중…`
                    : `정답입니다! 이번 ${room.turn}턴이 끝나면 순위와 점수가 공개됩니다. (${submittedCount}/${waitingUnsolved.length}명 제출)`
                  : `정답입니다! 이번 ${room.turn}턴이 끝날 때까지 기다리는 중… (같은 턴 동시 정답 시 무승부 재대결)`
                : room.phase === 'playing' && myTurnLocked
                  ? `${room.turn}턴 제출 완료! 위 신호등 결과를 확인하며 다른 참가자를 기다리는 중… (${submittedCount}/${waitingUnsolved.length}명 제출)${unlimitedHint}`
                  : roomApi.submissionNotice
                    ? roomApi.submissionNotice
                    : waitingForNextRound ? (
                        <>
                          <span className="banner-sentence">현재 라운드가 이미 진행 중입니다.</span>{' '}
                          <span className="banner-sentence">다음 라운드부터 참여할 수 있습니다.</span>
                        </>
                      )
                      : waitingForNextTurn
                        ? `진행 중인 ${room.turn}턴이 끝나면 다음 턴부터 바로 참여할 수 있습니다.`
                        : room.phase === 'playing' && room.lastTurnClosedByTimeout
                          ? `이전 턴 시간이 종료되어 ${room.turn}턴이 시작되었습니다!`
                          : null

            const revealTitle = isDrawResult
              ? '무승부! 재대결이 필요합니다'
              : isRoundOver
                ? iWonRound
                  ? room.format === 'classroom' && me?.solveRank
                    ? `${me.solveRank}등으로 정답 (+${me.roundScore}점)`
                    : '승리했습니다!'
                  : room.format === 'classroom' && me?.solvedAt && me.solveRank
                    ? `${me.solveRank}등으로 정답 (+${me.roundScore}점)`
                    : room.roundOutcome === 'win' && winnerIds[0]
                      ? `${room.players[winnerIds[0]]?.name ?? '상대방'} 승리!`
                      : '라운드가 종료되었습니다'
                : null

            const revealSubtitle = isDrawResult
              ? `같은 ${room.turn}턴에 ${tiedNames || '복수 참가자'}님이 동시에 정답을 맞혀 무승부입니다. 새 문제로 재대결하세요!`
              : null

            return (
              <PlayBoard
                puzzle={activePublicPuzzle}
                keyGroups={activeKeyGroups}
                rows={myOwnRows}
                pendingTokens={myPendingTokens}
                turnLocked={myTurnLocked}
                unlimitedTime={room.settings.timeLimitSec === 0}
                recoveredDraft={roomApi.recoveredDraft}
                disabled={room.phase !== 'playing' || waitingForNextTurn || waitingForNextRound}
                endsAt={room.endsAt}
                clockOffsetMs={clockOffsetMs}
                deferRevealUntilRoundEnd={room.phase === 'playing'}
                revealedAnswer={activeRevealedAnswer}
                revealTitle={revealTitle}
                revealSubtitle={revealSubtitle}
                revealTone={
                  isDrawResult
                    ? 'draw'
                    : iWonRound || (room.format === 'classroom' && Boolean(me?.solvedAt))
                      ? 'win'
                      : 'neutral'
                }
                onSubmitGuess={roomApi.submitGuess}
                onNextPuzzle={
                  isHost && isRoundOver
                    ? () => {
                        if (room.format === 'duel1v1') {
                          setCraftDraft([])
                          setCraftCursor(0)
                          roomApi.startDuelCrafting()
                        } else {
                          roomApi.startRound(
                            generateDistinctPuzzle(room.settings.mode, room.settings.subject, room.publicPuzzle?.id),
                          )
                        }
                      }
                    : undefined
                }
                nextLabel={
                  isDrawResult
                    ? '재대결 시작 →'
                    : room.format === 'duel1v1'
                      ? '다음 1:1 출제 대결 →'
                      : room.format === 'group'
                        ? '다음 랜덤 문제 시작 →'
                        : '다음 판 시작 →'
                }
                statusBanner={
                  waitingBanner ? (
                    waitingBanner
                  ) : isDrawResult ? (
                    <>
                      <span className="banner-sentence">같은 턴에 동시 정답으로 비겼습니다.</span>{' '}
                      <span className="banner-sentence">재대결을 진행해 주세요.</span>
                    </>
                  ) : isRoundOver ? (
                    <>
                      <span className="banner-sentence">라운드가 종료되었습니다.</span>{' '}
                      <span className="banner-sentence">정답과 해설을 확인하세요.</span>
                    </>
                  ) : null
                }
              />
            )
          })()}
        </div>
      ) : null}
    </div>
  )
}
