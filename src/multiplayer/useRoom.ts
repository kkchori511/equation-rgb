import { useCallback, useEffect, useRef, useState } from 'react'
import { CLASSIC_ALL_TOKENS, validateClassicEquation } from '../engine/classic'
import { getHighSchoolKeyGroups, validateHighSchoolSyntax } from '../engine/highschool'
import { evaluateSignals, isAllGreen } from '../engine/signal'
import type { GameMode, GuessRow, Puzzle, SignalColor, SubjectId } from '../engine/types'
import { connectRoomTransport, type RoomTransport, type TransportKind } from '../net/transport'
import { normalizeRoomState } from './normalize'
import {
  calculateClassroomScore,
  completeTournamentMatch,
  generateTournamentBracket,
  type BracketParticipant,
} from './tournament'
import type {
  JoinStatus,
  MultiFormat,
  PlayerProgress,
  PublicPuzzle,
  RevealedAnswer,
  RoomRole,
  RoomSettings,
  RoomState,
} from './types'

export interface UseRoomReturn {
  room: RoomState | null
  transportKind: TransportKind | null
  myId: string
  myRole: RoomRole | null
  joinStatus: JoinStatus
  connecting: boolean
  error: string | null
  /** Local player's own guess rows (always includes own typed tokens so player sees what they submitted) */
  myOwnRows: GuessRow[]
  createRoom: (opts: {
    roomCode: string
    format: MultiFormat
    hostName: string
    hostTeam?: string
    hostAlsoPlays?: boolean
    settings: RoomSettings
    initialBracketNames?: { name: string; team?: string }[]
  }) => Promise<void>
  joinRoom: (opts: {
    roomCode: string
    name: string
    team?: string
    role: RoomRole
  }) => Promise<void>
  leaveRoom: () => void
  // Host actions
  updateSettings: (patch: Partial<RoomSettings>) => void
  toggleBroadcasterReveal: () => void
  startRound: (puzzle: Puzzle) => void
  endRound: () => void
  assignTournamentSlot: (seedSlotId: string, realPlayerId: string | null) => void
  startTournamentMatch: (matchId: string, puzzle: Puzzle) => void
  forceMatchWinner: (matchId: string, winnerId: string) => void
  rematchTournamentMatch: (matchId: string, puzzle: Puzzle) => void
  startDuelCrafting: () => void
  // Player actions
  submitGuess: (tokens: string[]) => void
  submitCraftedPuzzle: (tokens: string[], mode: GameMode, subject: SubjectId) => void
}

const SESSION_ID_KEY = 'equation-rgb:player-id'
const SESSION_TOKENS_KEY = 'equation-rgb:my-tokens'

function loadSavedTokens(): Record<string, string[][]> {
  try {
    const raw = sessionStorage.getItem(SESSION_TOKENS_KEY)
    return raw ? (JSON.parse(raw) as Record<string, string[][]>) : {}
  } catch {
    return {}
  }
}

function saveTokensMap(map: Record<string, string[][]>): void {
  try {
    sessionStorage.setItem(SESSION_TOKENS_KEY, JSON.stringify(map))
  } catch {
    // ignore storage quota errors
  }
}

function getOrCreateClientId(): string {
  try {
    const saved = sessionStorage.getItem(SESSION_ID_KEY)
    if (saved) return saved
    const created = `u-${Math.random().toString(36).slice(2, 9)}`
    sessionStorage.setItem(SESSION_ID_KEY, created)
    return created
  } catch {
    return `u-${Math.random().toString(36).slice(2, 9)}`
  }
}

function toPublicPuzzle(puzzle: Puzzle): PublicPuzzle {
  return {
    id: puzzle.id,
    mode: puzzle.mode,
    subject: puzzle.subject,
    unit: puzzle.unit,
    title: puzzle.title,
    tokenLength: puzzle.tokens.length,
    given: puzzle.given,
    hint: puzzle.hint,
  }
}

function getAllowedTokensFor(mode: GameMode, subject: SubjectId): Set<string> {
  if (mode === 'classic') return new Set<string>(CLASSIC_ALL_TOKENS)
  return new Set<string>(getHighSchoolKeyGroups(subject).flatMap((g) => g.tokens))
}

/** Resolve actual playing participant ID for a tournament slot (assigned real player or seed slot) */
export function resolveSlotPlayerId(
  players: Record<string, PlayerProgress>,
  slotId: string | null,
): string | null {
  if (!slotId) return null
  const slot = players[slotId]
  if (!slot) return slotId
  return slot.assignedPlayerId || slotId
}

export function useRoom(): UseRoomReturn {
  const [myId] = useState<string>(() => getOrCreateClientId())
  const [room, setRoom] = useState<RoomState | null>(null)
  const [transportKind, setTransportKind] = useState<TransportKind | null>(null)
  const [myRole, setMyRole] = useState<RoomRole | null>(null)
  const [joinStatus, setJoinStatus] = useState<JoinStatus>('idle')
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Local map of roundId -> local player's own submitted token strings (persisted in sessionStorage for reload recovery) */
  const [myTokensByRound, setMyTokensByRound] = useState<Record<string, string[][]>>(() =>
    loadSavedTokens(),
  )

  const transportRef = useRef<RoomTransport | null>(null)
  const roomRef = useRef<RoomState | null>(null)
  const roleRef = useRef<RoomRole | null>(null)

  /** Host-only secret vault: NEVER serialized into RoomState while playing! */
  const secretPuzzleRef = useRef<Puzzle | null>(null)
  const secretDuelPuzzlesRef = useRef<Record<string, Puzzle>>({})
  const secretDuelCraftsRef = useRef<
    Record<string, { tokens: string[]; mode: GameMode; subject: SubjectId }>
  >({})
  /** Host-only full player guess token history (stripped from RoomState when broadcasterRevealTokens=false) */
  const hostFullRowsRef = useRef<Record<string, { tokens: string[]; signals: SignalColor[]; submittedAt: number }[]>>({})
  /** Deduplication of submitted requestIds */
  const processedReqIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    roomRef.current = room
  }, [room])

  useEffect(() => {
    roleRef.current = myRole
  }, [myRole])

  const cleanup = useCallback(() => {
    transportRef.current?.close()
    transportRef.current = null
    setTransportKind(null)
  }, [])

  useEffect(() => cleanup, [cleanup])

  const sanitizeForBroadcast = useCallback((state: RoomState): RoomState => {
    const reveal = state.broadcasterRevealTokens || state.phase === 'round-result' || state.phase === 'finished'
    const players: Record<string, PlayerProgress> = {}
    for (const [id, p] of Object.entries(state.players)) {
      const fullRows = hostFullRowsRef.current[id] ?? []
      players[id] = {
        ...p,
        rows: fullRows.map((r) => ({
          ...(reveal ? { tokens: r.tokens } : {}),
          signals: r.signals,
          submittedAt: r.submittedAt,
        })),
      }
    }
    return { ...state, players }
  }, [])

  const publishHostState = useCallback(
    (next: RoomState) => {
      const sanitized = sanitizeForBroadcast(next)
      roomRef.current = sanitized
      setRoom(sanitized)
      transportRef.current?.publishState(sanitized)
    },
    [sanitizeForBroadcast],
  )

  const applyHostMutation = useCallback(
    (mutator: (prev: RoomState) => RoomState) => {
      const prev = roomRef.current
      if (!prev || prev.hostId !== myId) return
      const mutated = mutator(prev)
      if (mutated === prev) return
      const next: RoomState = {
        ...mutated,
        version: prev.version + 1,
        updatedAt: Date.now(),
      }
      publishHostState(next)
    },
    [myId, publishHostState],
  )

  // Authoritative host deadline watcher: automatically ends round when endsAt is reached!
  useEffect(() => {
    if (!room || room.hostId !== myId || room.phase !== 'playing' || !room.endsAt) return
    const msLeft = room.endsAt - Date.now()
    const finalizeOnTimeout = () => {
      applyHostMutation((prev) => {
        if (prev.phase !== 'playing' || !prev.endsAt || Date.now() < prev.endsAt) return prev
        return buildRoundEndState(prev, secretPuzzleRef.current, secretDuelPuzzlesRef.current)
      })
    }
    if (msLeft <= 0) {
      finalizeOnTimeout()
      return
    }
    const timer = window.setTimeout(finalizeOnTimeout, msLeft + 50)
    return () => window.clearTimeout(timer)
  }, [applyHostMutation, myId, room])

  const handleHostGuess = useCallback(
    (
      prev: RoomState,
      playerId: string,
      roundId: string,
      reqId: string,
      tokens: string[],
    ): RoomState => {
      if (prev.phase !== 'playing') return prev
      if (roundId !== prev.roundId) return prev
      if (processedReqIdsRef.current.has(reqId)) return prev
      const now = Date.now()
      // Enforce authoritative host deadline
      if (prev.endsAt && now > prev.endsAt) {
        return buildRoundEndState(prev, secretPuzzleRef.current, secretDuelPuzzlesRef.current)
      }

      const player = prev.players[playerId]
      if (!player || player.role !== 'player' || player.solvedAt !== null) return prev
      if (
        prev.activeParticipantIds.length > 0 &&
        !prev.activeParticipantIds.includes(playerId)
      ) {
        return prev
      }

      const secretPuzzle =
        prev.format === 'duel1v1'
          ? secretDuelPuzzlesRef.current[playerId] ?? secretPuzzleRef.current
          : secretPuzzleRef.current
      if (!secretPuzzle || tokens.length !== secretPuzzle.tokens.length) return prev

      // Validate all tokens belong to the active subject/mode keypad
      const allowed = getAllowedTokensFor(secretPuzzle.mode, secretPuzzle.subject)
      if (!tokens.every((t) => allowed.has(t))) return prev

      processedReqIdsRef.current.add(reqId)

      const signals = evaluateSignals(tokens, secretPuzzle.tokens)
      const solved = isAllGreen(signals)

      const prevFull = hostFullRowsRef.current[playerId] ?? []
      const nextFull = [...prevFull, { tokens, signals, submittedAt: now }]
      hostFullRowsRef.current[playerId] = nextFull

      const alreadySolvedCount = Object.values(prev.players).filter((p) => p.solvedAt !== null).length
      const solveRank = solved ? alreadySolvedCount + 1 : null
      const elapsedMs = prev.roundStartedAt ? Math.max(0, now - prev.roundStartedAt) : 0
      const earned = solved
        ? calculateClassroomScore({
            rank: solveRank!,
            elapsedMs,
            timeLimitSec: prev.settings.timeLimitSec,
            attempts: nextFull.length,
          })
        : 0

      const updatedPlayer: PlayerProgress = {
        ...player,
        solvedAt: solved ? now : null,
        solveRank,
        roundScore: earned,
        totalScore: player.totalScore + earned,
      }

      const nextPlayers = { ...prev.players, [playerId]: updatedPlayer }
      let nextBracket = prev.bracket

      // Tournament auto-win on first solve by either active contestant!
      if (prev.format === 'tournament' && solved && prev.bracket?.activeMatchId) {
        const activeMatch = prev.bracket.matches.find((m) => m.id === prev.bracket?.activeMatchId)
        if (activeMatch) {
          const slotAPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerAId)
          const slotBPlayer = resolveSlotPlayerId(nextPlayers, activeMatch.playerBId)
          const winningSlotId =
            playerId === slotAPlayer
              ? activeMatch.playerAId
              : playerId === slotBPlayer
                ? activeMatch.playerBId
                : null

          if (winningSlotId) {
            nextBracket = completeTournamentMatch(prev.bracket, activeMatch.id, winningSlotId)
            return buildRoundEndState(
              { ...prev, players: nextPlayers, bracket: nextBracket },
              secretPuzzleRef.current,
              secretDuelPuzzlesRef.current,
              nextBracket.championId ? 'finished' : 'round-result',
            )
          }
        }
      }

      // Check if all connected active participants solved -> end round cleanly
      if (prev.format !== 'tournament') {
        const activeConnected = prev.activeParticipantIds
          .map((id) => nextPlayers[id])
          .filter((p): p is PlayerProgress => Boolean(p && p.role === 'player' && p.connected))
        if (activeConnected.length > 0 && activeConnected.every((p) => p.solvedAt !== null)) {
          return buildRoundEndState(
            { ...prev, players: nextPlayers },
            secretPuzzleRef.current,
            secretDuelPuzzlesRef.current,
          )
        }
      }

      return { ...prev, players: nextPlayers, bracket: nextBracket }
    },
    [],
  )

  const handleHostCraft = useCallback(
    (
      prev: RoomState,
      playerId: string,
      tokens: string[],
      mode: GameMode,
      subject: SubjectId,
    ): RoomState => {
      if (prev.phase !== 'crafting') return prev
      const player = prev.players[playerId]
      if (!player || player.role !== 'player') return prev

      // Enforce fair 1:1 rules: both players MUST match the room's mode, subject, fixed token length, and syntax
      if (mode !== prev.settings.mode) return prev
      if (mode === 'classic') {
        const check = validateClassicEquation(tokens)
        if (!check.valid) return prev
      } else {
        if (subject !== prev.settings.subject || subject === 'all') return prev
        const check = validateHighSchoolSyntax(tokens, subject, prev.settings.duelTokenLength)
        if (!check.valid) return prev
      }

      secretDuelCraftsRef.current[playerId] = { tokens, mode, subject }
      const nextPlayers: Record<string, PlayerProgress> = {
        ...prev.players,
        [playerId]: { ...player, craftedReady: true },
      }

      const readyIds = Object.values(nextPlayers)
        .filter((p) => p.role === 'player' && p.craftedReady && secretDuelCraftsRef.current[p.playerId])
        .map((p) => p.playerId)

      if (readyIds.length >= 2) {
        const [idA, idB] = readyIds
        const craftA = secretDuelCraftsRef.current[idA]
        const craftB = secretDuelCraftsRef.current[idB]
        const pA = nextPlayers[idA]
        const pB = nextPlayers[idB]

        const puzzleForA: Puzzle = {
          id: `duel-${idB}-${Date.now()}`,
          mode: craftB.mode,
          subject: craftB.subject,
          unit: '1:1 출제 대결',
          title: `${pB.name} 출제 수식`,
          tokens: craftB.tokens,
        }
        const puzzleForB: Puzzle = {
          id: `duel-${idA}-${Date.now()}`,
          mode: craftA.mode,
          subject: craftA.subject,
          unit: '1:1 출제 대결',
          title: `${pA.name} 출제 수식`,
          tokens: craftA.tokens,
        }

        secretDuelPuzzlesRef.current = {
          [idA]: puzzleForA,
          [idB]: puzzleForB,
        }
        hostFullRowsRef.current = {}
        processedReqIdsRef.current.clear()

        const now = Date.now()
        const roundId = `r-${prev.round + 1}-${now}`

        return {
          ...prev,
          phase: 'playing',
          round: prev.round + 1,
          roundId,
          publicPuzzle: null,
          revealedAnswer: null,
          duelPublicPuzzles: {
            [idA]: toPublicPuzzle(puzzleForA),
            [idB]: toPublicPuzzle(puzzleForB),
          },
          duelRevealedAnswers: {},
          activeParticipantIds: [idA, idB],
          roundStartedAt: now,
          endsAt: now + prev.settings.timeLimitSec * 1000,
          players: nextPlayers,
        }
      }

      return { ...prev, players: nextPlayers }
    },
    [],
  )

  const attachListeners = useCallback(
    (tr: RoomTransport, isHost: boolean) => {
      if (!isHost) {
        tr.onState((incomingRaw) => {
          if (!incomingRaw || typeof incomingRaw !== 'object') return
          const incoming = normalizeRoomState(incomingRaw as Partial<RoomState>)
          if (!incoming.roomCode || incoming.roomCode !== tr.roomCode) return
          if (roomRef.current && incoming.hostId !== roomRef.current.hostId) return
          if (roomRef.current && incoming.version < roomRef.current.version) return
          roomRef.current = incoming
          setRoom(incoming)
          setJoinStatus('joined')
          setConnecting(false)
          setError(null)
        })
        return
      }

      // Host listens for player actions
      tr.onAction((msg) => {
        if (msg.type === 'join_request') {
          const { playerId, name, team, role } = msg.payload as {
            playerId: string
            name: string
            team: string
            role: RoomRole
          }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) => {
            const existing = prev.players[playerId]
            const nextPlayers: Record<string, PlayerProgress> = {
              ...prev.players,
              [playerId]: existing
                ? { ...existing, name, team, role, connected: true }
                : {
                    playerId,
                    name,
                    team,
                    role,
                    connected: true,
                    totalScore: 0,
                    roundScore: 0,
                    rows: [],
                    solvedAt: null,
                    solveRank: null,
                  },
            }

            // In tournament mode, auto-match incoming player to an unassigned seed slot with matching name or team
            if (prev.format === 'tournament' && role === 'player') {
              const normName = name.trim().toLowerCase()
              const normTeam = team.trim().toLowerCase()
              for (const slot of Object.values(nextPlayers)) {
                if (slot.isSeedSlot && !slot.assignedPlayerId) {
                  const slotLabel = slot.name.trim().toLowerCase()
                  if (slotLabel === normName || (normTeam && slotLabel === normTeam)) {
                    nextPlayers[slot.playerId] = { ...slot, assignedPlayerId: playerId }
                    break
                  }
                }
              }
            }

            // Allow late joiners in classroom & group modes to play the active round immediately
            let nextActiveIds = prev.activeParticipantIds
            if (
              role === 'player' &&
              prev.phase === 'playing' &&
              (prev.format === 'classroom' || prev.format === 'group') &&
              !nextActiveIds.includes(playerId)
            ) {
              nextActiveIds = [...nextActiveIds, playerId]
            }

            return { ...prev, players: nextPlayers, activeParticipantIds: nextActiveIds }
          })
        } else if (msg.type === 'request_sync') {
          if (roomRef.current) tr.publishState(roomRef.current)
        } else if (msg.type === 'submit_guess') {
          const { playerId, roundId, reqId, tokens } = msg.payload as {
            playerId: string
            roundId: string
            reqId: string
            tokens: string[]
          }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) => handleHostGuess(prev, playerId, roundId, reqId, tokens))
        } else if (msg.type === 'submit_craft') {
          const { playerId, tokens, mode, subject } = msg.payload as {
            playerId: string
            tokens: string[]
            mode: GameMode
            subject: SubjectId
          }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) => handleHostCraft(prev, playerId, tokens, mode, subject))
        }
      })

      // Firebase presence listener to mark disconnected students cleanly
      tr.onPresence?.((presenceMap) => {
        applyHostMutation((prev) => {
          let changed = false
          const nextPlayers = { ...prev.players }
          for (const [pid, info] of Object.entries(presenceMap)) {
            const p = nextPlayers[pid]
            if (p && !p.isSeedSlot && p.connected !== info.online) {
              nextPlayers[pid] = { ...p, connected: info.online }
              changed = true
            }
          }
          if (!changed) return prev
          return { ...prev, players: nextPlayers }
        })
      })
    },
    [applyHostMutation, handleHostCraft, handleHostGuess],
  )

  const createRoom = useCallback<UseRoomReturn['createRoom']>(
    async ({
      roomCode,
      format,
      hostName,
      hostTeam = '',
      hostAlsoPlays = format === 'group' || format === 'duel1v1',
      settings,
      initialBracketNames,
    }) => {
      cleanup()
      setConnecting(true)
      setJoinStatus('joining')
      setError(null)
      secretPuzzleRef.current = null
      secretDuelPuzzlesRef.current = {}
      secretDuelCraftsRef.current = {}
      hostFullRowsRef.current = {}
      processedReqIdsRef.current.clear()

      try {
        const code = roomCode.trim().toUpperCase()
        const tr = await connectRoomTransport(code, myId, true)
        transportRef.current = tr
        setTransportKind(tr.kind)
        setMyRole('host')
        roleRef.current = 'host'

        const players: Record<string, PlayerProgress> = {
          [myId]: {
            playerId: myId,
            name: hostName.trim() || '방장',
            team: hostTeam.trim(),
            role: hostAlsoPlays ? 'player' : 'host',
            connected: true,
            totalScore: 0,
            roundScore: 0,
            rows: [],
            solvedAt: null,
            solveRank: null,
          },
        }

        let bracket = null
        if (format === 'tournament' && initialBracketNames && initialBracketNames.length >= 2) {
          const participants: BracketParticipant[] = initialBracketNames.map((item, idx) => {
            const id = `seed-${idx + 1}`
            players[id] = {
              playerId: id,
              name: item.name.trim() || `팀 ${idx + 1}`,
              team: item.team?.trim() ?? '',
              role: 'player',
              isSeedSlot: true,
              assignedPlayerId: null,
              connected: false,
              totalScore: 0,
              roundScore: 0,
              rows: [],
              solvedAt: null,
              solveRank: null,
            }
            return { id, name: players[id].name, team: players[id].team }
          })
          bracket = generateTournamentBracket(participants)
        }

        const initial: RoomState = {
          roomCode: code,
          format,
          hostId: myId,
          version: 1,
          phase: 'lobby',
          round: 0,
          roundId: 'lobby',
          settings,
          publicPuzzle: null,
          revealedAnswer: null,
          roundStartedAt: null,
          endsAt: null,
          activeParticipantIds: [],
          broadcasterRevealTokens: false,
          players,
          bracket,
          duelPublicPuzzles: {},
          duelRevealedAnswers: {},
          updatedAt: Date.now(),
        }

        attachListeners(tr, true)
        publishHostState(initial)
        setJoinStatus('joined')
      } catch (e) {
        setJoinStatus('error')
        setError(e instanceof Error ? e.message : '방 생성에 실패했습니다.')
      } finally {
        setConnecting(false)
      }
    },
    [attachListeners, cleanup, myId, publishHostState],
  )

  const joinRoom = useCallback<UseRoomReturn['joinRoom']>(
    async ({ roomCode, name, team = '', role }) => {
      cleanup()
      setConnecting(true)
      setJoinStatus('joining')
      setError(null)
      try {
        const code = roomCode.trim().toUpperCase()
        const tr = await connectRoomTransport(code, myId, false)

        if (tr.roomExists) {
          const exists = await tr.roomExists()
          if (!exists) {
            tr.close()
            setJoinStatus('not-found')
            setError(`방 코드 "${code}"를 찾을 수 없습니다. 코드를 다시 확인해 주세요.`)
            setConnecting(false)
            return
          }
        }

        transportRef.current = tr
        setTransportKind(tr.kind)
        setMyRole(role)
        roleRef.current = role

        attachListeners(tr, false)

        const announce = () => {
          tr.sendAction('join_request', {
            playerId: myId,
            name: name.trim() || (role === 'broadcaster' ? '중계 화면' : '참가자'),
            team: team.trim(),
            role,
          })
          tr.sendAction('request_sync', { playerId: myId })
        }

        announce()
        window.setTimeout(() => {
          if (!roomRef.current) announce()
        }, 600)
        window.setTimeout(() => {
          if (!roomRef.current) {
            setJoinStatus('not-found')
            setError(
              `방 "${code}"의 호스트 응답이 없습니다. 방 코드와 네트워크(같은 Wi-Fi 또는 클라우드 연결)를 확인해 주세요.`,
            )
            setConnecting(false)
          }
        }, 3500)
      } catch (e) {
        setJoinStatus('error')
        setError(e instanceof Error ? e.message : '방 입장에 실패했습니다.')
        setConnecting(false)
      }
    },
    [attachListeners, cleanup, myId],
  )

  const leaveRoom = useCallback(() => {
    cleanup()
    setRoom(null)
    roomRef.current = null
    setMyRole(null)
    roleRef.current = null
    setJoinStatus('idle')
    setError(null)
    setMyTokensByRound({})
  }, [cleanup])

  const updateSettings = useCallback(
    (patch: Partial<RoomSettings>) => {
      applyHostMutation((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      }))
    },
    [applyHostMutation],
  )

  const toggleBroadcasterReveal = useCallback(() => {
    applyHostMutation((prev) => ({
      ...prev,
      broadcasterRevealTokens: !prev.broadcasterRevealTokens,
    }))
  }, [applyHostMutation])

  const startRound = useCallback(
    (puzzle: Puzzle) => {
      secretPuzzleRef.current = puzzle
      hostFullRowsRef.current = {}
      processedReqIdsRef.current.clear()

      applyHostMutation((prev) => {
        const now = Date.now()
        const nextRound = prev.round + 1
        const roundId = `r-${nextRound}-${now}`
        const resetPlayers: Record<string, PlayerProgress> = {}
        const activeIds: string[] = []
        for (const [id, p] of Object.entries(prev.players)) {
          resetPlayers[id] = {
            ...p,
            roundScore: 0,
            rows: [],
            solvedAt: null,
            solveRank: null,
          }
          if (p.role === 'player' && !p.isSeedSlot) {
            activeIds.push(id)
          }
        }
        return {
          ...prev,
          phase: 'playing',
          round: nextRound,
          roundId,
          publicPuzzle: toPublicPuzzle(puzzle),
          revealedAnswer: null,
          roundStartedAt: now,
          endsAt: now + prev.settings.timeLimitSec * 1000,
          activeParticipantIds: activeIds,
          players: resetPlayers,
        }
      })
    },
    [applyHostMutation],
  )

  const endRound = useCallback(() => {
    applyHostMutation((prev) =>
      buildRoundEndState(prev, secretPuzzleRef.current, secretDuelPuzzlesRef.current),
    )
  }, [applyHostMutation])

  const assignTournamentSlot = useCallback(
    (seedSlotId: string, realPlayerId: string | null) => {
      applyHostMutation((prev) => {
        const slot = prev.players[seedSlotId]
        if (!slot || !slot.isSeedSlot) return prev
        return {
          ...prev,
          players: {
            ...prev.players,
            [seedSlotId]: { ...slot, assignedPlayerId: realPlayerId },
          },
        }
      })
    },
    [applyHostMutation],
  )

  const startTournamentMatch = useCallback(
    (matchId: string, puzzle: Puzzle) => {
      secretPuzzleRef.current = puzzle
      hostFullRowsRef.current = {}
      processedReqIdsRef.current.clear()

      applyHostMutation((prev) => {
        if (!prev.bracket || prev.bracket.activeMatchId) return prev
        const target = prev.bracket.matches.find((m) => m.id === matchId)
        if (!target || target.status !== 'ready' || !target.playerAId || !target.playerBId) return prev

        const realA = resolveSlotPlayerId(prev.players, target.playerAId)
        const realB = resolveSlotPlayerId(prev.players, target.playerBId)
        const contestants = [realA, realB].filter((x): x is string => Boolean(x))

        const now = Date.now()
        const endsAt = now + prev.settings.timeLimitSec * 1000
        const nextRound = prev.round + 1
        const roundId = `m-${matchId}-${now}`

        const resetPlayers: Record<string, PlayerProgress> = {}
        for (const [id, p] of Object.entries(prev.players)) {
          resetPlayers[id] = contestants.includes(id)
            ? { ...p, rows: [], solvedAt: null, solveRank: null, roundScore: 0 }
            : p
        }

        return {
          ...prev,
          phase: 'playing',
          round: nextRound,
          roundId,
          publicPuzzle: toPublicPuzzle(puzzle),
          revealedAnswer: null,
          roundStartedAt: now,
          endsAt,
          activeParticipantIds: contestants,
          players: resetPlayers,
          bracket: {
            ...prev.bracket,
            activeMatchId: matchId,
            matches: prev.bracket.matches.map((m) =>
              m.id === matchId ? { ...m, status: 'active', startedAt: now, endsAt } : m,
            ),
          },
        }
      })
    },
    [applyHostMutation],
  )

  const rematchTournamentMatch = useCallback(
    (matchId: string, puzzle: Puzzle) => {
      secretPuzzleRef.current = puzzle
      hostFullRowsRef.current = {}
      processedReqIdsRef.current.clear()

      applyHostMutation((prev) => {
        if (!prev.bracket) return prev
        const target = prev.bracket.matches.find((m) => m.id === matchId)
        if (!target || !target.playerAId || !target.playerBId) return prev

        const realA = resolveSlotPlayerId(prev.players, target.playerAId)
        const realB = resolveSlotPlayerId(prev.players, target.playerBId)
        const contestants = [realA, realB].filter((x): x is string => Boolean(x))
        const now = Date.now()
        const endsAt = now + prev.settings.timeLimitSec * 1000
        const roundId = `m-${matchId}-re-${now}`

        const resetPlayers: Record<string, PlayerProgress> = {}
        for (const [id, p] of Object.entries(prev.players)) {
          resetPlayers[id] = contestants.includes(id)
            ? { ...p, rows: [], solvedAt: null, solveRank: null, roundScore: 0 }
            : p
        }

        return {
          ...prev,
          phase: 'playing',
          round: prev.round + 1,
          roundId,
          publicPuzzle: toPublicPuzzle(puzzle),
          revealedAnswer: null,
          roundStartedAt: now,
          endsAt,
          activeParticipantIds: contestants,
          players: resetPlayers,
          bracket: {
            ...prev.bracket,
            activeMatchId: matchId,
            matches: prev.bracket.matches.map((m) =>
              m.id === matchId
                ? { ...m, status: 'active', winnerId: null, startedAt: now, endsAt }
                : m,
            ),
          },
        }
      })
    },
    [applyHostMutation],
  )

  const forceMatchWinner = useCallback(
    (matchId: string, winnerSlotId: string) => {
      applyHostMutation((prev) => {
        if (!prev.bracket) return prev
        const nextBracket = completeTournamentMatch(prev.bracket, matchId, winnerSlotId)
        return buildRoundEndState(
          { ...prev, bracket: nextBracket },
          secretPuzzleRef.current,
          secretDuelPuzzlesRef.current,
          nextBracket.championId ? 'finished' : 'round-result',
        )
      })
    },
    [applyHostMutation],
  )

  const startDuelCrafting = useCallback(() => {
    secretPuzzleRef.current = null
    secretDuelPuzzlesRef.current = {}
    secretDuelCraftsRef.current = {}
    hostFullRowsRef.current = {}
    processedReqIdsRef.current.clear()

    applyHostMutation((prev) => {
      const nextPlayers: Record<string, PlayerProgress> = {}
      for (const [id, p] of Object.entries(prev.players)) {
        nextPlayers[id] = {
          ...p,
          rows: [],
          solvedAt: null,
          solveRank: null,
          craftedReady: false,
        }
      }
      return {
        ...prev,
        phase: 'crafting',
        publicPuzzle: null,
        revealedAnswer: null,
        duelPublicPuzzles: {},
        duelRevealedAnswers: {},
        endsAt: null,
        players: nextPlayers,
      }
    })
  }, [applyHostMutation])

  const submitGuess = useCallback(
    (tokens: string[]) => {
      const prev = roomRef.current
      if (!prev || prev.phase !== 'playing') return
      const roundId = prev.roundId
      const reqId = `${myId}-${roundId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

      // Remember own submitted tokens locally & in sessionStorage so reload restores own guesses
      setMyTokensByRound((m) => {
        const next = {
          ...m,
          [roundId]: [...(m[roundId] ?? []), tokens],
        }
        saveTokensMap(next)
        return next
      })

      if (prev.hostId === myId) {
        applyHostMutation((r) => handleHostGuess(r, myId, roundId, reqId, tokens))
      } else {
        transportRef.current?.sendAction('submit_guess', {
          playerId: myId,
          roundId,
          reqId,
          tokens,
        })
      }
    },
    [applyHostMutation, handleHostGuess, myId],
  )

  const submitCraftedPuzzle = useCallback(
    (tokens: string[], mode: GameMode, subject: SubjectId) => {
      const prev = roomRef.current
      if (!prev) return
      if (prev.hostId === myId) {
        applyHostMutation((r) => handleHostCraft(r, myId, tokens, mode, subject))
      } else {
        transportRef.current?.sendAction('submit_craft', {
          playerId: myId,
          tokens,
          mode,
          subject,
        })
      }
    },
    [applyHostMutation, handleHostCraft, myId],
  )

  // Merge server signals with local player's own typed tokens
  const myOwnRows: GuessRow[] = (() => {
    if (!room) return []
    const me = room.players[myId]
    if (!me) return []
    const localTokens = myTokensByRound[room.roundId] ?? []
    return me.rows.map((r, idx) => ({
      tokens: r.tokens ?? localTokens[idx] ?? new Array<string>(r.signals.length).fill('?'),
      signals: r.signals,
      isSolved: r.signals.every((s) => s === 'green'),
      submittedAt: r.submittedAt,
    }))
  })()

  return {
    room,
    transportKind,
    myId,
    myRole,
    joinStatus,
    connecting,
    error,
    myOwnRows,
    createRoom,
    joinRoom,
    leaveRoom,
    updateSettings,
    toggleBroadcasterReveal,
    startRound,
    endRound,
    assignTournamentSlot,
    startTournamentMatch,
    forceMatchWinner,
    rematchTournamentMatch,
    startDuelCrafting,
    submitGuess,
    submitCraftedPuzzle,
  }
}

function buildRoundEndState(
  prev: RoomState,
  secretPuzzle: Puzzle | null,
  secretDuelPuzzles: Record<string, Puzzle>,
  explicitPhase?: 'round-result' | 'finished',
): RoomState {
  const revealedAnswer: RevealedAnswer | null = secretPuzzle
    ? { tokens: secretPuzzle.tokens, explanation: secretPuzzle.explanation }
    : prev.revealedAnswer

  const duelRevealedAnswers: Record<string, RevealedAnswer> = {}
  for (const [pid, puz] of Object.entries(secretDuelPuzzles)) {
    duelRevealedAnswers[pid] = { tokens: puz.tokens, explanation: puz.explanation }
  }

  const nextPhase =
    explicitPhase ??
    (prev.format === 'classroom' && prev.round >= prev.settings.totalRounds
      ? 'finished'
      : 'round-result')

  return {
    ...prev,
    phase: nextPhase,
    revealedAnswer,
    duelRevealedAnswers,
  }
}
