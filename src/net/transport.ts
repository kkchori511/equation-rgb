import { getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import {
  get,
  getDatabase,
  onChildAdded,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
  type Database,
  type Unsubscribe,
} from 'firebase/database'
import { stripUndefinedDeep } from '../multiplayer/normalize'

export type TransportKind = 'firebase-rtdb' | 'lan-ws' | 'local-broadcast'

export interface FirebaseEnvConfig {
  apiKey: string
  authDomain: string
  databaseURL: string
  projectId: string
  appId: string
}

export function getFirebaseEnvConfig(): FirebaseEnvConfig | null {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ?? ''
  const authDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ?? ''
  const databaseURL = (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined)?.trim() ?? ''
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ?? ''
  const appId = (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ?? ''

  if (!databaseURL) return null
  return { apiKey, authDomain, databaseURL, projectId, appId }
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseEnvConfig() !== null
}

let cachedApp: FirebaseApp | null = null
let cachedDb: Database | null = null

export function getFirebaseDb(): Database | null {
  const cfg = getFirebaseEnvConfig()
  if (!cfg) return null
  if (!cachedApp) {
    cachedApp = getApps()[0] ?? initializeApp(cfg)
  }
  if (!cachedDb) {
    cachedDb = getDatabase(cachedApp, cfg.databaseURL)
  }
  return cachedDb
}

export interface TransportMessage {
  type: string
  senderId: string
  targetId?: string
  payload: unknown
  ts: number
}

export interface PrivateTurnResult {
  roundId: string
  turn: number
  reqId: string
  signals: import('../engine/types').SignalColor[]
  isSolved: boolean
  submittedAt: number
}

export interface PrivateOpponentSnapshot {
  roundId: string
  rowsByPlayer: Record<string, import('../multiplayer/types').PublicGuessRow>
}

export interface RoomTransport {
  readonly kind: TransportKind
  readonly roomCode: string
  /** Publish authoritative host state (Firebase writes to /rooms/<code>/state; others broadcast) */
  publishState(state: unknown): void
  /** Send an action/message to the host (Firebase pushes to /rooms/<code>/inbox) */
  sendAction(type: string, payload: unknown): void
  /** Host sends a private immediate grading result ONLY to the submitting player */
  sendPrivateResult?(targetPlayerId: string, result: PrivateTurnResult): void
  /** Host sends private completed-turn opponent rows ONLY to active group-mode players (never spectators!) */
  sendPrivateOpponentRows?(targetPlayerId: string, snapshot: PrivateOpponentSnapshot): void
  /** Host responds to a client clock_ping ONLY to that client */
  sendClockPong?(targetPlayerId: string, payload: { t0: number; hostNow: number }): void
  /** Subscribe to authoritative state snapshots (for players & broadcaster) */
  onState(handler: (state: unknown) => void): () => void
  /** Subscribe to player actions (for host) */
  onAction(handler: (msg: TransportMessage) => void): () => void
  /** Subscribe to private immediate grading results addressed to this client */
  onPrivateResult?(handler: (result: PrivateTurnResult) => void): () => void
  /** Subscribe to private group-mode opponent rows addressed to this active player */
  onPrivateOpponentRows?(handler: (snapshot: PrivateOpponentSnapshot) => void): () => void
  /** Subscribe to host clock_pong responses addressed to this client */
  onClockPong?(handler: (payload: { t0: number; hostNow: number }) => void): () => void
  /** Subscribe to presence changes (online/offline map for host) */
  onPresence?(handler: (presence: Record<string, { online: boolean; ts: number }>) => void): () => void
  /** Check whether a room already exists before joining */
  roomExists?(): Promise<boolean>
  /** Optional server-clock offset in ms (serverNow - localNow) */
  getServerOffsetMs?(): number
  close(): void
}

function createFirebaseTransport(
  roomCode: string,
  senderId: string,
  isHost: boolean,
  db: Database,
): RoomTransport {
  const code = roomCode.toUpperCase()
  const stateRef = ref(db, `rooms/${code}/state`)
  const inboxRef = ref(db, `rooms/${code}/inbox`)
  const presenceAllRef = ref(db, `rooms/${code}/presence`)
  const myPresenceRef = ref(db, `rooms/${code}/presence/${senderId}`)
  const connectedRef = ref(db, '.info/connected')
  const serverOffsetRef = ref(db, '.info/serverTimeOffset')

  const unsubs: Unsubscribe[] = []
  let serverOffsetMs = 0

  const offsetUnsub = onValue(serverOffsetRef, (snap) => {
    const val = snap.val()
    if (typeof val === 'number' && Number.isFinite(val)) {
      serverOffsetMs = val
    }
  })
  unsubs.push(offsetUnsub)

  // Re-register presence + onDisconnect every time Firebase connects or reconnects
  const connUnsub = onValue(connectedRef, (snap) => {
    if (snap.val() !== true) return
    void onDisconnect(myPresenceRef)
      .set({ online: false, ts: Date.now() })
      .then(() => set(myPresenceRef, { online: true, ts: Date.now() }))
  })
  unsubs.push(connUnsub)

  if (isHost) {
    // Clear stale inbox and stale private results on room creation
    void remove(inboxRef)
    void remove(ref(db, `rooms/${code}/privateResults`))
    void remove(ref(db, `rooms/${code}/privateOpponents`))
  }

  return {
    kind: 'firebase-rtdb',
    roomCode: code,
    publishState(state) {
      void set(stateRef, stripUndefinedDeep(state))
    },
    sendAction(type, payload) {
      const msg: TransportMessage = { type, senderId, payload, ts: Date.now() }
      void push(inboxRef, stripUndefinedDeep(msg))
    },
    sendPrivateResult(targetPlayerId, result) {
      void set(
        ref(db, `rooms/${code}/privateResults/${targetPlayerId}`),
        stripUndefinedDeep(result),
      )
    },
    sendPrivateOpponentRows(targetPlayerId, snapshot) {
      void set(
        ref(db, `rooms/${code}/privateOpponents/${targetPlayerId}`),
        stripUndefinedDeep(snapshot),
      )
    },
    onState(handler) {
      const unsub = onValue(stateRef, (snap) => {
        const val = snap.val()
        if (val) handler(val)
      })
      unsubs.push(unsub)
      return unsub
    },
    onAction(handler) {
      const unsub = onChildAdded(inboxRef, (snap) => {
        const val = snap.val() as TransportMessage | null
        if (val && val.senderId !== senderId) {
          handler(val)
        }
        if (isHost && snap.key) {
          void remove(ref(db, `rooms/${code}/inbox/${snap.key}`))
        }
      })
      unsubs.push(unsub)
      return unsub
    },
    onPrivateResult(handler) {
      const myPrivateRef = ref(db, `rooms/${code}/privateResults/${senderId}`)
      const unsub = onValue(myPrivateRef, (snap) => {
        const val = snap.val() as PrivateTurnResult | null
        if (val && val.reqId && Array.isArray(val.signals)) {
          handler(val)
        }
      })
      unsubs.push(unsub)
      return unsub
    },
    onPrivateOpponentRows(handler) {
      const myOppRef = ref(db, `rooms/${code}/privateOpponents/${senderId}`)
      const unsub = onValue(myOppRef, (snap) => {
        const val = snap.val() as PrivateOpponentSnapshot | null
        if (val && typeof val.roundId === 'string') {
          handler({ roundId: val.roundId, rowsByPlayer: val.rowsByPlayer ?? {} })
        }
      })
      unsubs.push(unsub)
      return unsub
    },
    onPresence(handler) {
      const unsub = onValue(presenceAllRef, (snap) => {
        const val = (snap.val() as Record<string, { online: boolean; ts: number }> | null) ?? {}
        handler(val)
      })
      unsubs.push(unsub)
      return unsub
    },
    async roomExists() {
      const snap = await get(stateRef)
      return snap.exists()
    },
    getServerOffsetMs() {
      return serverOffsetMs
    },
    close() {
      for (const u of unsubs) u()
      unsubs.length = 0
      void set(myPresenceRef, { online: false, ts: Date.now() })
    },
  }
}

function createLocalBroadcastTransport(
  roomCode: string,
  senderId: string,
  isHost: boolean,
): RoomTransport {
  const code = roomCode.toUpperCase()
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`equation-rgb:${code}`) : null
  const stateListeners = new Set<(state: unknown) => void>()
  const actionListeners = new Set<(msg: TransportMessage) => void>()
  const privateResultListeners = new Set<(result: PrivateTurnResult) => void>()
  const privateOpponentListeners = new Set<(snapshot: PrivateOpponentSnapshot) => void>()
  const clockPongListeners = new Set<(payload: { t0: number; hostNow: number }) => void>()
  const presenceListeners = new Set<(presence: Record<string, { online: boolean; ts: number }>) => void>()
  const presenceMap: Record<string, { online: boolean; ts: number }> = {
    [senderId]: { online: true, ts: Date.now() },
  }

  const notifyPresence = () => {
    const snap = { ...presenceMap }
    for (const fn of presenceListeners) fn(snap)
  }

  const handleBeforeUnload = () => {
    bc?.postMessage({
      type: 'peer_presence',
      senderId,
      payload: { online: false },
      ts: Date.now(),
    } satisfies TransportMessage)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', handleBeforeUnload)
  }

  if (bc) {
    bc.onmessage = (ev) => {
      const msg = ev.data as TransportMessage
      if (!msg || msg.senderId === senderId) return
      if (msg.type === 'state_sync') {
        for (const fn of stateListeners) fn(msg.payload)
      } else if (msg.type === 'private_result') {
        if (msg.targetId === senderId && msg.payload) {
          for (const fn of privateResultListeners) fn(msg.payload as PrivateTurnResult)
        }
      } else if (msg.type === 'private_opponent') {
        if (msg.targetId === senderId && msg.payload) {
          for (const fn of privateOpponentListeners) fn(msg.payload as PrivateOpponentSnapshot)
        }
      } else if (msg.type === 'clock_pong') {
        if (msg.targetId === senderId && msg.payload) {
          for (const fn of clockPongListeners) fn(msg.payload as { t0: number; hostNow: number })
        }
      } else if (msg.type === 'peer_presence') {
        const online = Boolean((msg.payload as { online?: boolean } | null)?.online)
        presenceMap[msg.senderId] = { online, ts: msg.ts }
        notifyPresence()
      } else if (isHost) {
        presenceMap[msg.senderId] = { online: true, ts: msg.ts }
        for (const fn of actionListeners) fn(msg)
      }
    }
    bc.postMessage({
      type: 'peer_presence',
      senderId,
      payload: { online: true },
      ts: Date.now(),
    } satisfies TransportMessage)
  }

  return {
    kind: 'local-broadcast',
    roomCode: code,
    publishState(state) {
      bc?.postMessage({ type: 'state_sync', senderId, payload: state, ts: Date.now() } satisfies TransportMessage)
    },
    sendAction(type, payload) {
      bc?.postMessage({ type, senderId, payload, ts: Date.now() } satisfies TransportMessage)
    },
    sendPrivateResult(targetPlayerId, result) {
      bc?.postMessage({
        type: 'private_result',
        senderId,
        targetId: targetPlayerId,
        payload: result,
        ts: Date.now(),
      } satisfies TransportMessage)
    },
    sendPrivateOpponentRows(targetPlayerId, snapshot) {
      bc?.postMessage({
        type: 'private_opponent',
        senderId,
        targetId: targetPlayerId,
        payload: snapshot,
        ts: Date.now(),
      } satisfies TransportMessage)
    },
    sendClockPong(targetPlayerId, payload) {
      bc?.postMessage({
        type: 'clock_pong',
        senderId,
        targetId: targetPlayerId,
        payload,
        ts: Date.now(),
      } satisfies TransportMessage)
    },
    onState(handler) {
      stateListeners.add(handler)
      return () => stateListeners.delete(handler)
    },
    onAction(handler) {
      actionListeners.add(handler)
      return () => actionListeners.delete(handler)
    },
    onPrivateResult(handler) {
      privateResultListeners.add(handler)
      return () => privateResultListeners.delete(handler)
    },
    onPrivateOpponentRows(handler) {
      privateOpponentListeners.add(handler)
      return () => privateOpponentListeners.delete(handler)
    },
    onClockPong(handler) {
      clockPongListeners.add(handler)
      return () => clockPongListeners.delete(handler)
    },
    onPresence(handler) {
      presenceListeners.add(handler)
      return () => presenceListeners.delete(handler)
    },
    close() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload)
      }
      bc?.postMessage({
        type: 'peer_presence',
        senderId,
        payload: { online: false },
        ts: Date.now(),
      } satisfies TransportMessage)
      stateListeners.clear()
      actionListeners.clear()
      privateResultListeners.clear()
      clockPongListeners.clear()
      presenceListeners.clear()
      bc?.close()
    },
  }
}

async function tryLanWebSocketTransport(
  roomCode: string,
  senderId: string,
  isHost: boolean,
): Promise<RoomTransport | null> {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return null
  const host = window.location.hostname
  const isLocalOrLan =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('192.168.') ||
    host.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith('.local')

  if (!isLocalOrLan) return null

  const code = roomCode.toUpperCase()
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const roleParam = isHost ? 'host' : 'client'
  const url = `${proto}//${window.location.host}/ws-relay?room=${encodeURIComponent(code)}&role=${roleParam}&clientId=${encodeURIComponent(senderId)}`

  return new Promise<RoomTransport | null>((resolve) => {
    let settled = false
    const ws = new WebSocket(url)
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          ws.close()
        } catch {
          // ignore
        }
        resolve(null)
      }
    }, 1200)

    const stateListeners = new Set<(state: unknown) => void>()
    const actionListeners = new Set<(msg: TransportMessage) => void>()
    const privateResultListeners = new Set<(result: PrivateTurnResult) => void>()
    const privateOpponentListeners = new Set<(snapshot: PrivateOpponentSnapshot) => void>()
    const clockPongListeners = new Set<(payload: { t0: number; hostNow: number }) => void>()
    const presenceListeners = new Set<(presence: Record<string, { online: boolean; ts: number }>) => void>()
    let latestPresence: Record<string, { online: boolean; ts: number }> | null = null

    ws.onopen = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as TransportMessage
          if (!msg || msg.senderId === senderId) return
          if (msg.type === 'state_sync') {
            for (const fn of stateListeners) fn(msg.payload)
          } else if (msg.type === 'private_result') {
            if (msg.targetId === senderId && msg.payload) {
              for (const fn of privateResultListeners) fn(msg.payload as PrivateTurnResult)
            }
          } else if (msg.type === 'private_opponent') {
            if (msg.targetId === senderId && msg.payload) {
              for (const fn of privateOpponentListeners) fn(msg.payload as PrivateOpponentSnapshot)
            }
          } else if (msg.type === 'clock_pong') {
            if (msg.targetId === senderId && msg.payload) {
              for (const fn of clockPongListeners) fn(msg.payload as { t0: number; hostNow: number })
            }
          } else if (msg.type === 'presence_sync') {
            const pMap = (msg.payload as Record<string, { online: boolean; ts: number }> | null) ?? {}
            latestPresence = pMap
            for (const fn of presenceListeners) fn(pMap)
          } else if (isHost) {
            for (const fn of actionListeners) fn(msg)
          }
        } catch {
          // ignore malformed messages
        }
      }
      resolve({
        kind: 'lan-ws',
        roomCode: code,
        publishState(state) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'state_sync', senderId, payload: state, ts: Date.now() }))
          }
        },
        sendAction(type, payload) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type, senderId, payload, ts: Date.now() }))
          }
        },
        sendPrivateResult(targetPlayerId, result) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'private_result',
                senderId,
                targetId: targetPlayerId,
                payload: result,
                ts: Date.now(),
              }),
            )
          }
        },
        sendPrivateOpponentRows(targetPlayerId, snapshot) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'private_opponent',
                senderId,
                targetId: targetPlayerId,
                payload: snapshot,
                ts: Date.now(),
              }),
            )
          }
        },
        sendClockPong(targetPlayerId, payload) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'clock_pong',
                senderId,
                targetId: targetPlayerId,
                payload,
                ts: Date.now(),
              }),
            )
          }
        },
        onState(handler) {
          stateListeners.add(handler)
          return () => stateListeners.delete(handler)
        },
        onAction(handler) {
          actionListeners.add(handler)
          return () => actionListeners.delete(handler)
        },
        onPrivateResult(handler) {
          privateResultListeners.add(handler)
          return () => privateResultListeners.delete(handler)
        },
        onPrivateOpponentRows(handler) {
          privateOpponentListeners.add(handler)
          return () => privateOpponentListeners.delete(handler)
        },
        onClockPong(handler) {
          clockPongListeners.add(handler)
          return () => clockPongListeners.delete(handler)
        },
        onPresence(handler) {
          presenceListeners.add(handler)
          if (latestPresence) handler(latestPresence)
          return () => presenceListeners.delete(handler)
        },
        close() {
          stateListeners.clear()
          actionListeners.clear()
          privateResultListeners.clear()
          clockPongListeners.clear()
          presenceListeners.clear()
          try {
            ws.close()
          } catch {
            // ignore
          }
        },
      })
    }

    ws.onerror = () => {
      if (!settled) {
        settled = true
        window.clearTimeout(timer)
        resolve(null)
      }
    }
  })
}

export async function connectRoomTransport(
  roomCode: string,
  senderId: string,
  isHost: boolean,
): Promise<RoomTransport> {
  const db = getFirebaseDb()
  if (db) {
    return createFirebaseTransport(roomCode, senderId, isHost, db)
  }

  const lan = await tryLanWebSocketTransport(roomCode, senderId, isHost)
  if (lan) return lan

  return createLocalBroadcastTransport(roomCode, senderId, isHost)
}
