import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameMode, GuessRow, Puzzle, SubjectId } from '../engine/types'
import { connectRoomTransport, type RoomTransport, type TransportKind } from '../net/transport'
import { normalizeRoomState } from './normalize'
import {
  generateTournamentBracket,
  type BracketParticipant,
} from './tournament'
import {
  buildRoundEndState,
  closeTurnTransition,
  createEmptyHostVault,
  findScopedFirstSolver,
  forceMatchWinnerTransition,
  handleCraftTransition,
  handleGuessTransition,
  handleLeaveTransition,
  handlePresenceTransition,
  rematchTournamentMatchTransition,
  resolveSlotPlayerId,
  startDuelCraftingTransition,
  startRoundTransition,
  startTournamentMatchTransition,
  type HostSecretVault,
} from './turnEngine'
import type {
  JoinStatus,
  MultiFormat,
  PlayerProgress,
  RoomRole,
  RoomSettings,
  RoomState,
} from './types'

export { resolveSlotPlayerId }

export interface RecoveredDraft {
  key: string
  tokens: string[]
}

export interface UseRoomReturn {
  room: RoomState | null
  transportKind: TransportKind | null
  myId: string
  myRole: RoomRole | null
  joinStatus: JoinStatus
  connecting: boolean
  error: string | null
  /** Notice shown when an in-flight guess was rejected (e.g. turn closed before arrival) */
  submissionNotice: string | null
  /** Draft restored automatically if an in-flight guess was not accepted in the turn */
  recoveredDraft: RecoveredDraft | null
  /** Local player's own guess rows (always includes own typed tokens so player sees what they submitted) */
  myOwnRows: GuessRow[]
  /** Tokens currently in-flight over the network before host returns immediate graded signals */
  myPendingTokens: string[] | null
  /** True while a guess is still in-flight over the network awaiting host confirmation */
  mySubmitting: boolean
  /** True when the player has already been confirmed for the current turn and must wait for others before next input */
  myTurnLocked: boolean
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
  forceRevealTurn: () => void
  returnToLobby: () => void
  assignTournamentSlot: (seedSlotId: string, realPlayerId: string | null) => void
  startTournamentMatch: (matchId: string, puzzle: Puzzle) => void
  forceMatchWinner: (matchId: string, winnerId: string) => void
  rematchTournamentMatch: (matchId: string, puzzle: Puzzle) => void
  startDuelCrafting: () => void
  // Player actions
  submitGuess: (tokens: string[]) => void
  submitCraftedPuzzle: (tokens: string[], mode: GameMode, subject: SubjectId) => void
}

interface InFlightSubmission {
  roundId: string
  turn: number
  reqId: string
  tokens: string[]
}

const SESSION_ID_KEY = 'equation-rgb:player-id'
const SESSION_TOKENS_BY_REQ_KEY = 'equation-rgb:my-tokens-by-req'

function loadSavedTokensByReq(): Record<string, Record<string, string[]>> {
  try {
    const raw = sessionStorage.getItem(SESSION_TOKENS_BY_REQ_KEY)
    return raw ? (JSON.parse(raw) as Record<string, Record<string, string[]>>) : {}
  } catch {
    return {}
  }
}

function saveTokensByReq(map: Record<string, Record<string, string[]>>): void {
  try {
    sessionStorage.setItem(SESSION_TOKENS_BY_REQ_KEY, JSON.stringify(map))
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

export function useRoom(): UseRoomReturn {
  const [myId] = useState<string>(() => getOrCreateClientId())
  const [room, setRoom] = useState<RoomState | null>(null)
  const [transportKind, setTransportKind] = useState<TransportKind | null>(null)
  const [myRole, setMyRole] = useState<RoomRole | null>(null)
  const [joinStatus, setJoinStatus] = useState<JoinStatus>('idle')
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submissionNotice, setSubmissionNotice] = useState<string | null>(null)
  const [recoveredDraft, setRecoveredDraft] = useState<RecoveredDraft | null>(null)

  /** Local map of roundId -> (reqId | `turn:${n}`) -> local player's own submitted tokens */
  const [myTokensByReq, setMyTokensByReq] = useState<Record<string, Record<string, string[]>>>(() =>
    loadSavedTokensByReq(),
  )
  const [inFlight, setInFlight] = useState<InFlightSubmission | null>(null)
  const inFlightRef = useRef<InFlightSubmission | null>(null)

  const transportRef = useRef<RoomTransport | null>(null)
  const roomRef = useRef<RoomState | null>(null)
  const roleRef = useRef<RoomRole | null>(null)

  /** Host-only secret vault: NEVER serialized into RoomState while playing! */
  const vaultRef = useRef<HostSecretVault>(createEmptyHostVault())

  const updateInFlight = useCallback((next: InFlightSubmission | null) => {
    inFlightRef.current = next
    setInFlight(next)
  }, [])

  useEffect(() => {
    roomRef.current = room
  }, [room])

  useEffect(() => {
    roleRef.current = myRole
  }, [myRole])

  // Reconcile local in-flight submission against authoritative host state updates
  useEffect(() => {
    const pending = inFlightRef.current
    if (!room || !pending) return

    const me = room.players[myId]
    const confirmedInRows = Boolean(me?.rows.some((r) => r.reqId === pending.reqId))

    if (confirmedInRows) {
      // Immediately accepted & graded! Clear in-flight spinner; myOwnRows now displays the signals
      updateInFlight(null)
      setSubmissionNotice(null)
      setRecoveredDraft(null)
      return
    }

    if (room.roundId !== pending.roundId) {
      updateInFlight(null)
      setSubmissionNotice(null)
      setRecoveredDraft(null)
      return
    }

    if (room.phase !== 'playing') {
      updateInFlight(null)
      setSubmissionNotice('라운드가 마감되어 마지막 제출이 반영되지 않았습니다.')
      return
    }

    if (room.turn > pending.turn) {
      updateInFlight(null)
      setRecoveredDraft({ key: pending.reqId, tokens: pending.tokens })
      setSubmissionNotice(
        '이전 턴이 먼저 마감되어 제출이 반영되지 않았습니다. 수식을 확인한 뒤 다시 제출해 주세요.',
      )
    }
  }, [myId, room, updateInFlight])

  // Auto-retry and timeout-recover in-flight client submission (prevents permanent lock in unlimited mode on packet loss)
  useEffect(() => {
    if (!inFlight || !room || room.hostId === myId) return
    const snapshot = inFlight
    const retryTimer = window.setTimeout(() => {
      if (inFlightRef.current?.reqId !== snapshot.reqId) return
      transportRef.current?.sendAction('submit_guess', {
        playerId: myId,
        roundId: snapshot.roundId,
        turn: snapshot.turn,
        reqId: snapshot.reqId,
        tokens: snapshot.tokens,
      })
    }, 3000)

    const timeoutTimer = window.setTimeout(() => {
      if (inFlightRef.current?.reqId !== snapshot.reqId) return
      updateInFlight(null)
      setRecoveredDraft({ key: snapshot.reqId, tokens: snapshot.tokens })
      setSubmissionNotice(
        '호스트 응답이 지연되어 제출이 확인되지 않았습니다. 네트워크를 확인한 뒤 다시 제출해 주세요.',
      )
    }, 8000)

    return () => {
      window.clearTimeout(retryTimer)
      window.clearTimeout(timeoutTimer)
    }
  }, [inFlight, myId, room, updateInFlight])

  // Clear stale notices when a new round starts
  useEffect(() => {
    setSubmissionNotice(null)
    setRecoveredDraft(null)
  }, [room?.roundId])

  const cleanup = useCallback(() => {
    transportRef.current?.close()
    transportRef.current = null
    setTransportKind(null)
  }, [])

  useEffect(() => cleanup, [cleanup])

  const sanitizeForBroadcast = useCallback((state: RoomState): RoomState => {
    const roundEnded = state.phase === 'round-result' || state.phase === 'finished'
    const players: Record<string, PlayerProgress> = {}
    for (const [id, p] of Object.entries(state.players)) {
      const fullRows = vaultRef.current.hostFullRows[id] ?? []
      players[id] = {
        ...p,
        rows: fullRows.map((r) => {
          const isSolvedRow = r.signals.length > 0 && r.signals.every((s) => s === 'green')
          const isCompletedPriorTurn = r.turn !== undefined && r.turn < state.turn
          // P0 protection: NEVER broadcast solved tokens or current-turn tokens while playing!
          const canRevealTokens =
            roundEnded ||
            (state.broadcasterRevealTokens && !isSolvedRow && isCompletedPriorTurn)
          return {
            ...(r.reqId ? { reqId: r.reqId } : {}),
            ...(r.turn !== undefined ? { turn: r.turn } : {}),
            ...(canRevealTokens ? { tokens: r.tokens } : {}),
            signals: r.signals,
            submittedAt: r.submittedAt,
          }
        }),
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

  // Authoritative host PER-TURN deadline watcher: advances/closes the current turn when endsAt is reached
  useEffect(() => {
    if (!room || room.hostId !== myId || room.phase !== 'playing' || !room.endsAt) return
    const msLeft = room.endsAt - Date.now()
    const finalizeTurnTimeout = () => {
      applyHostMutation((prev) => {
        const now = Date.now()
        if (prev.phase !== 'playing' || !prev.endsAt || now < prev.endsAt) return prev
        return closeTurnTransition(prev, vaultRef.current, { now, timedOut: true })
      })
    }
    if (msLeft <= 0) {
      finalizeTurnTimeout()
      return
    }
    const timer = window.setTimeout(finalizeTurnTimeout, msLeft + 50)
    return () => window.clearTimeout(timer)
  }, [applyHostMutation, myId, room])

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
            // Enforce 2~4 player cap on group mode (5th+ newcomers join as spectator/broadcaster)
            const activeGroupCount = Object.values(prev.players).filter(
              (p) => p.role === 'player' && !p.isSeedSlot && !p.left,
            ).length
            const resolvedRole: RoomRole =
              !existing && prev.format === 'group' && role === 'player' && activeGroupCount >= 4
                ? 'broadcaster'
                : role
            const nextPlayers: Record<string, PlayerProgress> = {
              ...prev.players,
              [playerId]: existing
                ? { ...existing, name, team, role: resolvedRole, connected: true, left: false }
                : {
                    playerId,
                    name,
                    team,
                    role: resolvedRole,
                    connected: true,
                    totalScore: 0,
                    roundScore: 0,
                    rows: [],
                    solvedAt: null,
                    solvedTurn: null,
                    solveRank: null,
                  },
            }

            // In tournament mode, auto-match incoming player to an unassigned seed slot with matching name or team
            if (prev.format === 'tournament' && resolvedRole === 'player') {
              const alreadyAssigned = Object.values(nextPlayers).some(
                (slot) => slot.isSeedSlot && slot.assignedPlayerId === playerId,
              )
              if (!alreadyAssigned) {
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
            }

            // Late joiners in classroom & group modes join activeParticipantIds;
            // if nobody has submitted in the current turn yet (or turn had 0 targets), include them right away;
            // otherwise they enter cleanly on the next turn.
            let nextActiveIds = prev.activeParticipantIds
            let nextTurnTargets = prev.turnTargetIds
            if (
              resolvedRole === 'player' &&
              prev.phase === 'playing' &&
              (prev.format === 'classroom' || prev.format === 'group')
            ) {
              if (!nextActiveIds.includes(playerId)) {
                nextActiveIds = [...nextActiveIds, playerId]
              }
              if (
                (nextTurnTargets.length === 0 || prev.turnSubmittedIds.length === 0) &&
                !nextTurnTargets.includes(playerId)
              ) {
                nextTurnTargets = [...nextTurnTargets, playerId]
              }
            }

            return {
              ...prev,
              players: nextPlayers,
              activeParticipantIds: nextActiveIds,
              turnTargetIds: nextTurnTargets,
            }
          })
        } else if (msg.type === 'leave_room') {
          const { playerId } = msg.payload as { playerId: string }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) => handleLeaveTransition(prev, vaultRef.current, playerId))
        } else if (msg.type === 'request_sync') {
          if (roomRef.current) tr.publishState(roomRef.current)
        } else if (msg.type === 'submit_guess') {
          const { playerId, roundId, reqId, tokens, turn } = msg.payload as {
            playerId: string
            roundId: string
            reqId: string
            tokens: string[]
            turn?: number
          }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) =>
            handleGuessTransition(prev, vaultRef.current, {
              playerId,
              roundId,
              reqId,
              tokens,
              submittedTurn: turn,
            }),
          )
        } else if (msg.type === 'submit_craft') {
          const { playerId, craftSessionId, tokens, mode, subject } = msg.payload as {
            playerId: string
            craftSessionId?: string
            tokens: string[]
            mode: GameMode
            subject: SubjectId
          }
          if (!playerId || playerId !== msg.senderId) return
          applyHostMutation((prev) =>
            handleCraftTransition(prev, vaultRef.current, {
              playerId,
              craftSessionId,
              tokens,
              mode,
              subject,
            }),
          )
        }
      })

      // Presence listener (Firebase RTDB, LAN WS relay, and local BroadcastChannel)
      tr.onPresence?.((presenceMap) => {
        applyHostMutation((prev) => handlePresenceTransition(prev, vaultRef.current, presenceMap))
      })
    },
    [applyHostMutation],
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
      setSubmissionNotice(null)
      setRecoveredDraft(null)
      updateInFlight(null)
      setMyTokensByReq(loadSavedTokensByReq())
      vaultRef.current = createEmptyHostVault()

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
            solvedTurn: null,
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
              solvedTurn: null,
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
          protocolVersion: 3,
          phase: 'lobby',
          round: 0,
          roundId: 'lobby',
          turn: 0,
          turnTargetIds: [],
          turnSubmittedIds: [],
          consecutiveEmptyTurns: 0,
          roundOutcome: null,
          roundWinnerIds: [],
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
    [attachListeners, cleanup, myId, publishHostState, updateInFlight],
  )

  const joinRoom = useCallback<UseRoomReturn['joinRoom']>(
    async ({ roomCode, name, team = '', role }) => {
      cleanup()
      setConnecting(true)
      setJoinStatus('joining')
      setError(null)
      setSubmissionNotice(null)
      setRecoveredDraft(null)
      updateInFlight(null)
      setMyTokensByReq(loadSavedTokensByReq())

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
    [attachListeners, cleanup, myId, updateInFlight],
  )

  const leaveRoom = useCallback(() => {
    const current = roomRef.current
    if (current && current.hostId !== myId) {
      transportRef.current?.sendAction('leave_room', { playerId: myId })
    }
    cleanup()
    setRoom(null)
    roomRef.current = null
    setMyRole(null)
    roleRef.current = null
    setJoinStatus('idle')
    setError(null)
    setSubmissionNotice(null)
    setRecoveredDraft(null)
    updateInFlight(null)
  }, [cleanup, myId, updateInFlight])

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
      applyHostMutation((prev) => startRoundTransition(prev, vaultRef.current, puzzle))
    },
    [applyHostMutation],
  )

  const endRound = useCallback(() => {
    applyHostMutation((prev) => {
      const vault = vaultRef.current
      if (prev.phase === 'playing' && prev.format !== 'classroom') {
        const closed = closeTurnTransition(prev, vault, { now: Date.now(), timedOut: false })
        if (closed.phase !== 'playing') return closed
      }
      // Scope rank-1 lookup strictly to current round/match participants (never leak previous tournament match winner!)
      const first = findScopedFirstSolver(prev)
      return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
        outcome: first ? 'win' : 'manual-end',
        winnerIds: first ? [first.playerId] : [],
      })
    })
  }, [applyHostMutation])

  const forceRevealTurn = useCallback(() => {
    applyHostMutation((prev) => {
      if (prev.phase !== 'playing') return prev
      return closeTurnTransition(prev, vaultRef.current, { now: Date.now(), timedOut: false })
    })
  }, [applyHostMutation])

  const returnToLobby = useCallback(() => {
    applyHostMutation((prev) => {
      vaultRef.current.secretPuzzle = null
      vaultRef.current.secretDuelPuzzles = {}
      vaultRef.current.secretDuelCrafts = {}
      const nextPlayers: Record<string, PlayerProgress> = {}
      for (const [id, p] of Object.entries(prev.players)) {
        nextPlayers[id] = { ...p, craftedReady: false }
      }
      return {
        ...prev,
        phase: 'lobby',
        turn: 0,
        turnTargetIds: [],
        turnSubmittedIds: [],
        activeParticipantIds: [],
        endsAt: null,
        roundOutcome: null,
        roundWinnerIds: [],
        players: nextPlayers,
      }
    })
  }, [applyHostMutation])

  const assignTournamentSlot = useCallback(
    (seedSlotId: string, realPlayerId: string | null) => {
      applyHostMutation((prev) => {
        // Lock slot assignments while a match is actively playing
        if (prev.phase === 'playing') return prev
        const slot = prev.players[seedSlotId]
        if (!slot || !slot.isSeedSlot) return prev
        // Ensure a real player can never be assigned to two tournament slots at once
        const nextPlayers: Record<string, PlayerProgress> = { ...prev.players }
        if (realPlayerId) {
          for (const [id, p] of Object.entries(nextPlayers)) {
            if (p.isSeedSlot && id !== seedSlotId && p.assignedPlayerId === realPlayerId) {
              nextPlayers[id] = { ...p, assignedPlayerId: null }
            }
          }
        }
        nextPlayers[seedSlotId] = { ...slot, assignedPlayerId: realPlayerId }
        return {
          ...prev,
          players: nextPlayers,
        }
      })
    },
    [applyHostMutation],
  )

  const startTournamentMatch = useCallback(
    (matchId: string, puzzle: Puzzle) => {
      applyHostMutation((prev) =>
        startTournamentMatchTransition(prev, vaultRef.current, matchId, puzzle),
      )
    },
    [applyHostMutation],
  )

  const rematchTournamentMatch = useCallback(
    (matchId: string, puzzle: Puzzle) => {
      applyHostMutation((prev) =>
        rematchTournamentMatchTransition(prev, vaultRef.current, matchId, puzzle),
      )
    },
    [applyHostMutation],
  )

  const forceMatchWinner = useCallback(
    (matchId: string, winnerSlotId: string) => {
      applyHostMutation((prev) =>
        forceMatchWinnerTransition(prev, vaultRef.current, matchId, winnerSlotId),
      )
    },
    [applyHostMutation],
  )

  const startDuelCrafting = useCallback(() => {
    applyHostMutation((prev) => startDuelCraftingTransition(prev, vaultRef.current))
  }, [applyHostMutation])

  const submitGuess = useCallback(
    (tokens: string[]) => {
      const prev = roomRef.current
      if (!prev || prev.phase !== 'playing') return
      const me = prev.players[myId]
      if (!me || me.solvedAt !== null) return
      if (prev.turnTargetIds.length > 0 && !prev.turnTargetIds.includes(myId)) return
      if (prev.turnSubmittedIds.includes(myId)) return
      if (
        inFlightRef.current &&
        inFlightRef.current.roundId === prev.roundId &&
        inFlightRef.current.turn === prev.turn
      ) {
        return
      }

      const roundId = prev.roundId
      const turn = prev.turn
      const reqId = `${myId}-${roundId}-t${turn}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const submittedCopy = [...tokens]

      setSubmissionNotice(null)
      setRecoveredDraft(null)
      updateInFlight({ roundId, turn, reqId, tokens: submittedCopy })

      // Persist own tokens keyed by reqId (and by turn for reload recovery)
      setMyTokensByReq((m) => {
        const roundMap = {
          ...(m[roundId] ?? {}),
          [reqId]: submittedCopy,
          [`turn:${turn}`]: submittedCopy,
        }
        const next = { ...m, [roundId]: roundMap }
        saveTokensByReq(next)
        return next
      })

      if (prev.hostId === myId) {
        applyHostMutation((r) =>
          handleGuessTransition(r, vaultRef.current, {
            playerId: myId,
            roundId,
            reqId,
            tokens: submittedCopy,
            submittedTurn: turn,
          }),
        )
      } else {
        transportRef.current?.sendAction('submit_guess', {
          playerId: myId,
          roundId,
          turn,
          reqId,
          tokens: submittedCopy,
        })
      }
    },
    [applyHostMutation, myId, updateInFlight],
  )

  const submitCraftedPuzzle = useCallback(
    (tokens: string[], mode: GameMode, subject: SubjectId) => {
      const prev = roomRef.current
      if (!prev || prev.phase !== 'crafting') return
      if (prev.players[myId]?.craftedReady) return
      const craftSessionId = prev.roundId
      if (prev.hostId === myId) {
        applyHostMutation((r) =>
          handleCraftTransition(r, vaultRef.current, {
            playerId: myId,
            craftSessionId,
            tokens,
            mode,
            subject,
          }),
        )
      } else {
        transportRef.current?.sendAction('submit_craft', {
          playerId: myId,
          craftSessionId,
          tokens,
          mode,
          subject,
        })
      }
    },
    [applyHostMutation, myId],
  )

  // Merge server signals with local player's own typed tokens matched strictly by reqId (fallback turn)
  const myOwnRows: GuessRow[] = (() => {
    if (!room) return []
    const me = room.players[myId]
    if (!me) return []
    const roundMap = myTokensByReq[room.roundId] ?? {}
    return me.rows.map((r) => ({
      tokens:
        r.tokens ??
        (r.reqId ? roundMap[r.reqId] : undefined) ??
        (r.turn !== undefined ? roundMap[`turn:${r.turn}`] : undefined) ??
        new Array<string>(r.signals.length).fill('?'),
      signals: r.signals,
      isSolved: r.signals.every((s) => s === 'green'),
      submittedAt: r.submittedAt,
    }))
  })()

  // Pending row only shows briefly while the guess is in-flight over the network;
  // once host returns the graded row, myOwnRows immediately displays the green/yellow/red signals!
  const myPendingTokens: string[] | null = (() => {
    if (!room || room.phase !== 'playing') return null
    const me = room.players[myId]
    if (!me || me.solvedAt !== null) return null
    if (
      inFlight &&
      inFlight.roundId === room.roundId &&
      inFlight.turn === room.turn &&
      !me.rows.some((r) => r.reqId === inFlight.reqId)
    ) {
      return inFlight.tokens
    }
    return null
  })()

  const mySubmitting = Boolean(myPendingTokens)

  // Strict turn lock: once confirmed in turnSubmittedIds (or in-flight), lock input until next turn!
  const myTurnLocked = Boolean(
    room &&
      room.phase === 'playing' &&
      !room.players[myId]?.solvedAt &&
      (room.turnSubmittedIds.includes(myId) || mySubmitting),
  )

  return {
    room,
    transportKind,
    myId,
    myRole,
    joinStatus,
    connecting,
    error,
    submissionNotice,
    recoveredDraft,
    myOwnRows,
    myPendingTokens,
    mySubmitting,
    myTurnLocked,
    createRoom,
    joinRoom,
    leaveRoom,
    updateSettings,
    toggleBroadcasterReveal,
    startRound,
    endRound,
    forceRevealTurn,
    returnToLobby,
    assignTournamentSlot,
    startTournamentMatch,
    forceMatchWinner,
    rematchTournamentMatch,
    startDuelCrafting,
    submitGuess,
    submitCraftedPuzzle,
  }
}
