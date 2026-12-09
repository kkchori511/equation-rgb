import { useCallback, useEffect, useRef, useState } from 'react'
import type { GameMode, GuessRow, Puzzle, SubjectId } from '../engine/types'
import {
  connectRoomTransport,
  type PrivateOpponentSnapshot,
  type PrivateTurnResult,
  type RoomTransport,
  type TransportKind,
} from '../net/transport'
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
  PublicGuessRow,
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
  /** Local player's own guess rows (committed rows + immediate private current-turn result) */
  myOwnRows: GuessRow[]
  /** Tokens currently in-flight over the network before host returns immediate graded signals */
  myPendingTokens: string[] | null
  /** True while a guess is still in-flight over the network awaiting host confirmation */
  mySubmitting: boolean
  /** True when the player has already been confirmed for the current turn and must wait for others before next input */
  myTurnLocked: boolean
  /** True when the local player has already solved in the current in-progress turn (private until turn closes!) */
  mySolvedThisTurn: boolean
  /** Private group-mode opponents' latest completed non-solved rows (delivered ONLY to active players, never spectators!) */
  privateOpponentRows: Record<string, PublicGuessRow>
  /** Clock offset in ms (syncedNow - localNow) for synchronized countdown across devices */
  clockOffsetMs: number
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
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0)
  const clockOffsetRef = useRef<number>(0)

  /** Local map of roundId -> (reqId | `turn:${n}`) -> local player's own submitted tokens */
  const [myTokensByReq, setMyTokensByReq] = useState<Record<string, Record<string, string[]>>>(() =>
    loadSavedTokensByReq(),
  )
  const [inFlight, setInFlight] = useState<InFlightSubmission | null>(null)
  const inFlightRef = useRef<InFlightSubmission | null>(null)
  /** Private immediate signal result for the current in-progress turn (never leaked to other players!) */
  const [privateTurnResult, setPrivateTurnResult] = useState<PrivateTurnResult | null>(null)
  /** Private group-mode opponent recent rows delivered ONLY to active group players (P1-6) */
  const [privateOpponentSnap, setPrivateOpponentSnap] = useState<PrivateOpponentSnapshot | null>(null)

  const transportRef = useRef<RoomTransport | null>(null)
  const roomRef = useRef<RoomState | null>(null)
  const roleRef = useRef<RoomRole | null>(null)

  /** Host-only secret vault: NEVER serialized into RoomState while playing! */
  const vaultRef = useRef<HostSecretVault>(createEmptyHostVault())

  const updateInFlight = useCallback((next: InFlightSubmission | null) => {
    inFlightRef.current = next
    setInFlight(next)
  }, [])

  /** Authoritative synced current timestamp: Firebase server time axis on RTDB, host clock on LAN/local */
  const getSyncedNow = useCallback((): number => {
    const tr = transportRef.current
    if (tr?.kind === 'firebase-rtdb' && tr.getServerOffsetMs) {
      return Date.now() + tr.getServerOffsetMs()
    }
    return Date.now() + clockOffsetRef.current
  }, [])

  const deliverPrivateResult = useCallback(
    (targetPlayerId: string, result: PrivateTurnResult) => {
      if (targetPlayerId === myId) {
        setPrivateTurnResult(result)
      } else {
        transportRef.current?.sendPrivateResult?.(targetPlayerId, result)
      }
    },
    [myId],
  )

  useEffect(() => {
    roomRef.current = room
  }, [room])

  useEffect(() => {
    roleRef.current = myRole
  }, [myRole])

  // Sync Firebase `.info/serverTimeOffset` into React state so countdown clocks share the exact server time axis (P1-2)
  useEffect(() => {
    if (transportKind !== 'firebase-rtdb') return
    const syncFb = () => {
      const off = transportRef.current?.getServerOffsetMs?.() ?? 0
      if (off !== clockOffsetRef.current) {
        clockOffsetRef.current = off
        setClockOffsetMs(off)
      }
    }
    syncFb()
    const id = window.setInterval(syncFb, 2000)
    return () => window.clearInterval(id)
  }, [transportKind])

  // Round-trip clock_ping on LAN/local clients (immune to stale snapshot cache age — P1-2!)
  useEffect(() => {
    if (!room || room.hostId === myId || transportKind === 'firebase-rtdb') return
    const sendPing = () => {
      transportRef.current?.sendAction('clock_ping', { playerId: myId, t0: Date.now() })
    }
    sendPing()
    const id = window.setInterval(sendPing, 30_000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') sendPing()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [myId, room?.hostId, room?.roomCode, transportKind])

  // Reconcile local in-flight submission against authoritative host state & private immediate result
  useEffect(() => {
    const pending = inFlightRef.current
    if (!room || !pending) return

    const me = room.players[myId]
    const confirmedInRows = Boolean(me?.rows.some((r) => r.reqId === pending.reqId))
    const confirmedPrivately = Boolean(
      privateTurnResult &&
        privateTurnResult.reqId === pending.reqId &&
        privateTurnResult.roundId === pending.roundId,
    )
    const confirmedInTurn =
      room.roundId === pending.roundId &&
      room.turn === pending.turn &&
      room.turnSubmittedIds.includes(myId)

    if (confirmedInRows || confirmedPrivately || confirmedInTurn) {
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
  }, [myId, privateTurnResult, room, updateInFlight])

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

  // Clear stale notices & private result when a new round starts
  useEffect(() => {
    setSubmissionNotice(null)
    setRecoveredDraft(null)
    setPrivateTurnResult(null)
  }, [room?.roundId])

  const cleanup = useCallback(() => {
    transportRef.current?.close()
    transportRef.current = null
    setTransportKind(null)
  }, [])

  useEffect(() => cleanup, [cleanup])

  const sanitizeForBroadcast = useCallback((state: RoomState): RoomState => {
    const roundEnded = state.phase === 'round-result' || state.phase === 'finished'
    // 1:1 duel & tournament spectators may see all completed prior turns' tokens.
    // Classroom & group public RoomState strips ALL tokens while playing so spectators NEVER receive hint tokens over the wire (P1-6).
    const spectatorShowsTokens = state.format === 'duel1v1' || state.format === 'tournament'
    const players: Record<string, PlayerProgress> = {}
    for (const [id, p] of Object.entries(state.players)) {
      const fullRows = vaultRef.current.hostFullRows[id] ?? []
      players[id] = {
        ...p,
        rows: fullRows.map((r) => {
          const isSolvedRow = r.signals.length > 0 && r.signals.every((s) => s === 'green')
          const isCompletedPriorTurn = r.turn !== undefined && r.turn < state.turn
          const canRevealTokens =
            roundEnded || (spectatorShowsTokens && !isSolvedRow && isCompletedPriorTurn)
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

      // Deliver group-mode opponents' latest completed non-solved row ONLY to active group players (never spectators!) (P1-6)
      if (next.format === 'group' && next.phase === 'playing') {
        const latestByPlayer: Record<string, PublicGuessRow> = {}
        for (const [pid, p] of Object.entries(next.players)) {
          if (p.role !== 'player' || p.isSeedSlot) continue
          const fullRows = vaultRef.current.hostFullRows[pid] ?? []
          for (let i = fullRows.length - 1; i >= 0; i--) {
            const r = fullRows[i]
            const solved = r.signals.length > 0 && r.signals.every((s) => s === 'green')
            if (!solved && r.turn !== undefined && r.turn < next.turn) {
              latestByPlayer[pid] = {
                ...(r.reqId ? { reqId: r.reqId } : {}),
                ...(r.turn !== undefined ? { turn: r.turn } : {}),
                tokens: r.tokens,
                signals: r.signals,
                submittedAt: r.submittedAt,
              }
              break
            }
          }
        }
        const snapPayload: PrivateOpponentSnapshot = {
          roundId: next.roundId,
          rowsByPlayer: latestByPlayer,
        }
        for (const [pid, p] of Object.entries(next.players)) {
          if (p.role !== 'player' || p.isSeedSlot || p.left) continue
          if (pid === myId) {
            setPrivateOpponentSnap(snapPayload)
          } else {
            transportRef.current?.sendPrivateOpponentRows?.(pid, snapPayload)
          }
        }
      } else if (next.phase !== 'playing') {
        setPrivateOpponentSnap(null)
      }
    },
    [myId, sanitizeForBroadcast],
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
        updatedAt: getSyncedNow(),
      }
      publishHostState(next)
    },
    [getSyncedNow, myId, publishHostState],
  )

  // Authoritative host PER-TURN deadline watcher (setTimeout + 1s interval fallback against throttled tabs)
  useEffect(() => {
    if (!room || room.hostId !== myId || room.phase !== 'playing' || !room.endsAt) return
    const finalizeTurnTimeout = () => {
      applyHostMutation((prev) => {
        const now = getSyncedNow()
        if (prev.phase !== 'playing' || !prev.endsAt || now < prev.endsAt) return prev
        return closeTurnTransition(prev, vaultRef.current, { now, timedOut: true })
      })
    }
    const msLeft = room.endsAt - getSyncedNow()
    if (msLeft <= 0) {
      finalizeTurnTimeout()
      return
    }
    const timer = window.setTimeout(finalizeTurnTimeout, msLeft + 50)
    const poll = window.setInterval(finalizeTurnTimeout, 1000)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(poll)
    }
  }, [applyHostMutation, getSyncedNow, myId, room])

  // Client safety ping: if host tab was backgrounded past endsAt, nudge host with exact roundId & turn (P2-6)
  useEffect(() => {
    if (!room || room.hostId === myId || room.phase !== 'playing' || !room.endsAt) return
    const targetEndsAt = room.endsAt
    const targetRoundId = room.roundId
    const targetTurn = room.turn
    const check = () => {
      if (getSyncedNow() >= targetEndsAt + 1500) {
        transportRef.current?.sendAction('turn_timeout_check', {
          playerId: myId,
          roundId: targetRoundId,
          turn: targetTurn,
        })
      }
    }
    const id = window.setInterval(check, 2500)
    return () => window.clearInterval(id)
  }, [getSyncedNow, myId, room])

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

        // Private immediate signal result listener (only receives messages addressed to myId!)
        tr.onPrivateResult?.((res) => {
          setPrivateTurnResult(res)
        })

        // Private group-mode opponent rows listener (only delivered to active group players, never spectators!)
        tr.onPrivateOpponentRows?.((snap) => {
          setPrivateOpponentSnap(snap)
        })

        // Round-trip clock sync response for LAN/local transports (P1-2)
        tr.onClockPong?.(({ t0, hostNow }) => {
          const t1 = Date.now()
          const rtt = Math.max(0, t1 - t0)
          if (rtt > 5000) return // ignore severely delayed outliers
          const estimatedOffset = Math.round(hostNow - (t0 + rtt / 2))
          clockOffsetRef.current = estimatedOffset
          setClockOffsetMs(estimatedOffset)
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

            // Late joiners in classroom & group modes:
            // In classroom, once a prior turn has already locked roundParticipantCount (> 0), late joiners wait for next round (P1-4).
            let nextActiveIds = prev.activeParticipantIds
            let nextTurnTargets = prev.turnTargetIds
            const classroomScoreLocked =
              prev.format === 'classroom' && (prev.roundParticipantCount ?? 0) > 0
            if (
              resolvedRole === 'player' &&
              prev.phase === 'playing' &&
              (prev.format === 'classroom' || prev.format === 'group') &&
              !classroomScoreLocked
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
          applyHostMutation((prev) =>
            handleLeaveTransition(prev, vaultRef.current, playerId, getSyncedNow()),
          )
        } else if (msg.type === 'request_sync') {
          if (roomRef.current) tr.publishState(roomRef.current)
        } else if (msg.type === 'clock_ping') {
          const { playerId, t0 } = msg.payload as { playerId: string; t0: number }
          if (!playerId || playerId !== msg.senderId || typeof t0 !== 'number') return
          tr.sendClockPong?.(playerId, { t0, hostNow: getSyncedNow() })
        } else if (msg.type === 'turn_timeout_check') {
          const { roundId, turn } = (msg.payload as { roundId?: string; turn?: number }) ?? {}
          applyHostMutation((prev) => {
            const now = getSyncedNow()
            if (prev.phase !== 'playing' || !prev.endsAt || now < prev.endsAt) return prev
            if (roundId && roundId !== prev.roundId) return prev
            if (typeof turn === 'number' && turn !== prev.turn) return prev
            return closeTurnTransition(prev, vaultRef.current, { now, timedOut: true })
          })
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
              now: getSyncedNow(),
              onPrivateResult: deliverPrivateResult,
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
              now: getSyncedNow(),
            }),
          )
        }
      })

      tr.onPresence?.((presenceMap) => {
        applyHostMutation((prev) =>
          handlePresenceTransition(prev, vaultRef.current, presenceMap, getSyncedNow()),
        )
      })
    },
    [applyHostMutation, deliverPrivateResult, getSyncedNow],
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
      setPrivateTurnResult(null)
      clockOffsetRef.current = 0
      setClockOffsetMs(0)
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
          protocolVersion: 4,
          phase: 'lobby',
          round: 0,
          roundId: 'lobby',
          turn: 0,
          turnTargetIds: [],
          turnSubmittedIds: [],
          roundParticipantCount: 0,
          consecutiveEmptyTurns: 0,
          lastTurnClosedByTimeout: false,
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
          updatedAt: getSyncedNow(),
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
    [attachListeners, cleanup, getSyncedNow, myId, publishHostState, updateInFlight],
  )

  const joinRoom = useCallback<UseRoomReturn['joinRoom']>(
    async ({ roomCode, name, team = '', role }) => {
      cleanup()
      setConnecting(true)
      setJoinStatus('joining')
      setError(null)
      setSubmissionNotice(null)
      setRecoveredDraft(null)
      setPrivateTurnResult(null)
      clockOffsetRef.current = 0
      setClockOffsetMs(0)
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
    setPrivateTurnResult(null)
    clockOffsetRef.current = 0
    setClockOffsetMs(0)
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
      applyHostMutation((prev) =>
        startRoundTransition(prev, vaultRef.current, puzzle, getSyncedNow()),
      )
    },
    [applyHostMutation, getSyncedNow],
  )

  const endRound = useCallback(() => {
    applyHostMutation((prev) => {
      const vault = vaultRef.current
      if (prev.phase === 'playing' && Object.keys(vault.pendingTurnRows).length > 0) {
        const closed = closeTurnTransition(prev, vault, { now: getSyncedNow(), timedOut: false })
        if (closed.phase !== 'playing') return closed
        const firstAfter = findScopedFirstSolver(closed)
        return buildRoundEndState(closed, vault.secretPuzzle, vault.secretDuelPuzzles, {
          outcome: firstAfter ? 'win' : 'manual-end',
          winnerIds: firstAfter ? [firstAfter.playerId] : [],
        })
      }
      const first = findScopedFirstSolver(prev)
      return buildRoundEndState(prev, vault.secretPuzzle, vault.secretDuelPuzzles, {
        outcome: first ? 'win' : 'manual-end',
        winnerIds: first ? [first.playerId] : [],
      })
    })
  }, [applyHostMutation, getSyncedNow])

  const forceRevealTurn = useCallback(() => {
    applyHostMutation((prev) => {
      if (prev.phase !== 'playing') return prev
      return closeTurnTransition(prev, vaultRef.current, { now: getSyncedNow(), timedOut: false })
    })
  }, [applyHostMutation, getSyncedNow])

  const returnToLobby = useCallback(() => {
    applyHostMutation((prev) => {
      vaultRef.current.secretPuzzle = null
      vaultRef.current.secretDuelPuzzles = {}
      vaultRef.current.secretDuelCrafts = {}
      vaultRef.current.pendingTurnRows = {}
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
        lastTurnClosedByTimeout: false,
        roundOutcome: null,
        roundWinnerIds: [],
        players: nextPlayers,
      }
    })
  }, [applyHostMutation])

  const assignTournamentSlot = useCallback(
    (seedSlotId: string, realPlayerId: string | null) => {
      applyHostMutation((prev) => {
        if (prev.phase === 'playing') return prev
        const slot = prev.players[seedSlotId]
        if (!slot || !slot.isSeedSlot) return prev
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
        startTournamentMatchTransition(prev, vaultRef.current, matchId, puzzle, getSyncedNow()),
      )
    },
    [applyHostMutation, getSyncedNow],
  )

  const rematchTournamentMatch = useCallback(
    (matchId: string, puzzle: Puzzle) => {
      applyHostMutation((prev) =>
        rematchTournamentMatchTransition(prev, vaultRef.current, matchId, puzzle, getSyncedNow()),
      )
    },
    [applyHostMutation, getSyncedNow],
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
    applyHostMutation((prev) =>
      startDuelCraftingTransition(prev, vaultRef.current, getSyncedNow()),
    )
  }, [applyHostMutation, getSyncedNow])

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
            now: getSyncedNow(),
            onPrivateResult: deliverPrivateResult,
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
    [applyHostMutation, deliverPrivateResult, getSyncedNow, myId, updateInFlight],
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
            now: getSyncedNow(),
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
    [applyHostMutation, getSyncedNow, myId],
  )

  // Active private result for the current in-progress turn (if not yet committed into room.players[myId].rows)
  const activePrivateRow: PrivateTurnResult | null = (() => {
    if (!room || room.phase !== 'playing' || !privateTurnResult) return null
    if (privateTurnResult.roundId !== room.roundId || privateTurnResult.turn !== room.turn) {
      return null
    }
    const me = room.players[myId]
    if (me?.rows.some((r) => r.reqId === privateTurnResult.reqId)) return null
    return privateTurnResult
  })()

  // Merge committed server rows + immediate private current-turn row so local player sees own signals right away!
  const myOwnRows: GuessRow[] = (() => {
    if (!room) return []
    const me = room.players[myId]
    if (!me) return []
    const roundMap = myTokensByReq[room.roundId] ?? {}
    const committed: GuessRow[] = me.rows.map((r) => ({
      tokens:
        r.tokens ??
        (r.reqId ? roundMap[r.reqId] : undefined) ??
        (r.turn !== undefined ? roundMap[`turn:${r.turn}`] : undefined) ??
        new Array<string>(r.signals.length).fill('?'),
      signals: r.signals,
      isSolved: r.signals.every((s) => s === 'green'),
      submittedAt: r.submittedAt,
    }))
    if (activePrivateRow) {
      committed.push({
        tokens:
          roundMap[activePrivateRow.reqId] ??
          roundMap[`turn:${activePrivateRow.turn}`] ??
          new Array<string>(activePrivateRow.signals.length).fill('?'),
        signals: activePrivateRow.signals,
        isSolved: activePrivateRow.isSolved,
        submittedAt: activePrivateRow.submittedAt,
      })
    }
    return committed
  })()

  const mySolvedThisTurn = Boolean(activePrivateRow?.isSolved)

  // Pending dashed row only displays briefly while the submission is in-flight before private/public confirmation
  const myPendingTokens: string[] | null = (() => {
    if (!room || room.phase !== 'playing') return null
    const me = room.players[myId]
    if (!me || me.solvedAt !== null || activePrivateRow) return null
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

  const myTurnLocked = Boolean(
    room &&
      room.phase === 'playing' &&
      !room.players[myId]?.solvedAt &&
      (room.turnSubmittedIds.includes(myId) || mySubmitting || Boolean(activePrivateRow)),
  )

  const privateOpponentRows: Record<string, PublicGuessRow> =
    room &&
    room.phase === 'playing' &&
    privateOpponentSnap &&
    privateOpponentSnap.roundId === room.roundId
      ? privateOpponentSnap.rowsByPlayer
      : {}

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
    mySolvedThisTurn,
    privateOpponentRows,
    clockOffsetMs,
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
