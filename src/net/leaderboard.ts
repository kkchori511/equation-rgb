import { onValue, ref, runTransaction, serverTimestamp } from 'firebase/database'
import { getFirebaseDb } from './transport'

export type LeaderboardMode = 'challenge10m' | 'timeattack3'
export type LeaderboardSource = 'firebase' | 'local'

export interface LeaderboardEntry {
  id: string
  mode: LeaderboardMode
  name: string
  /** challenge10m: solved puzzle count (1..500); timeattack3: always 3 */
  solved: number
  /** timeattack3: total elapsed ms rounded to 10ms (1000..3_600_000); challenge10m: 600_000 */
  elapsedMs: number
  /** total guess rows submitted (>= solved) */
  attempts: number
  createdAt: number
}

export interface LeaderboardSnapshot {
  entries: LeaderboardEntry[]
  source: LeaderboardSource
  loading: boolean
}

export const LEADERBOARD_TOP_LIMIT = 10
export const CHALLENGE_DURATION_MS = 600_000
const TIMEATTACK_MIN_MS = 1000
const TIMEATTACK_MAX_MS = 3_600_000
const CHALLENGE_MAX_SOLVED = 500
const CLOUD_WRITE_TIMEOUT_MS = 5000
const CLOUD_READ_TIMEOUT_MS = 4000

const LOCAL_LEGACY_PREFIX = 'equation-rgb:leaderboard:v1:'
const LOCAL_ITEM_PREFIX = 'equation-rgb:lb-item:v2:'
const LOCAL_SYNCED_PREFIX = 'equation-rgb:lb-synced:v1:'
const LOCAL_CHANGE_EVENT = 'equation-rgb:leaderboard-local-change'
const RTDB_LEADERBOARD_ROOT = 'rooms/_leaderboards'
const SAVED_PLAYER_NAME_KEY = 'equation-rgb:solo-player-name'
const BEST_TIMEATTACK_KEY = 'equation-rgb:best-ta3-ms'

const syncingModes = new Set<LeaderboardMode>()

function isEntrySynced(mode: LeaderboardMode, id: string): boolean {
  try {
    return localStorage.getItem(`${LOCAL_SYNCED_PREFIX}${mode}:${id}`) === '1'
  } catch {
    return false
  }
}

function markEntrySynced(mode: LeaderboardMode, id: string): void {
  try {
    localStorage.setItem(`${LOCAL_SYNCED_PREFIX}${mode}:${id}`, '1')
  } catch {
    // ignore storage errors
  }
}

/** Format elapsed ms to centiseconds (mm:ss.cc) so display precision matches ranking precision */
export function formatElapsedPrecision(ms: number): string {
  const safe = Math.max(0, Math.round(ms / 10) * 10)
  const totalCentis = Math.floor(safe / 10)
  const centis = totalCentis % 100
  const totalSec = Math.floor(totalCentis / 100)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
}

/** Backwards-compatible alias */
export const formatElapsedTenths = formatElapsedPrecision

export function normalizeElapsedMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0
  return Math.max(10, Math.round(ms / 10) * 10)
}

export function sanitizeLeaderboardName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 16)
}

export function loadSavedSoloName(): string {
  try {
    return sanitizeLeaderboardName(localStorage.getItem(SAVED_PLAYER_NAME_KEY) || '')
  } catch {
    return ''
  }
}

export function saveSoloName(name: string): void {
  try {
    const clean = sanitizeLeaderboardName(name)
    if (clean) localStorage.setItem(SAVED_PLAYER_NAME_KEY, clean)
  } catch {
    // ignore preference save failure
  }
}

export function loadBestTimeAttackMs(): number {
  try {
    const v = Number(localStorage.getItem(BEST_TIMEATTACK_KEY) || '0')
    return Number.isFinite(v) && v >= TIMEATTACK_MIN_MS ? normalizeElapsedMs(v) : 0
  } catch {
    return 0
  }
}

export function saveBestTimeAttackMs(elapsedMs: number): void {
  try {
    const clean = normalizeElapsedMs(elapsedMs)
    if (clean < TIMEATTACK_MIN_MS) return
    const prev = loadBestTimeAttackMs()
    if (prev === 0 || clean < prev) {
      localStorage.setItem(BEST_TIMEATTACK_KEY, String(clean))
    }
  } catch {
    // ignore preference save failure
  }
}

export function normalizeLeaderboardEntry(
  id: string,
  mode: LeaderboardMode,
  raw: unknown,
): LeaderboardEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const resolvedId = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : id
  const name = typeof r.name === 'string' ? sanitizeLeaderboardName(r.name) : ''
  const solved =
    typeof r.solved === 'number' && Number.isFinite(r.solved) && Number.isInteger(r.solved)
      ? r.solved
      : 0
  const elapsedMs =
    typeof r.elapsedMs === 'number' && Number.isFinite(r.elapsedMs)
      ? normalizeElapsedMs(r.elapsedMs)
      : 0
  const attempts =
    typeof r.attempts === 'number' && Number.isFinite(r.attempts) && Number.isInteger(r.attempts)
      ? r.attempts
      : 0
  const createdAt =
    typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt >= 0
      ? Math.floor(r.createdAt)
      : 0

  if (!name || !resolvedId) return null
  if (mode === 'challenge10m') {
    if (solved < 1 || solved > CHALLENGE_MAX_SOLVED) return null
    if (attempts < solved) return null
  } else {
    if (solved !== 3) return null
    if (elapsedMs < TIMEATTACK_MIN_MS || elapsedMs > TIMEATTACK_MAX_MS) return null
    if (attempts < 3) return null
  }

  return {
    id: resolvedId,
    mode,
    name,
    solved,
    elapsedMs: mode === 'challenge10m' ? CHALLENGE_DURATION_MS : elapsedMs,
    attempts,
    createdAt,
  }
}

export function sortLeaderboard(
  mode: LeaderboardMode,
  entries: LeaderboardEntry[],
  limit = LEADERBOARD_TOP_LIMIT,
): LeaderboardEntry[] {
  const dedup = new Map<string, LeaderboardEntry>()
  for (const raw of entries) {
    const valid = normalizeLeaderboardEntry(raw.id, mode, raw)
    if (valid) dedup.set(valid.id, valid)
  }

  const sorted = [...dedup.values()].sort((a, b) => {
    if (mode === 'challenge10m') {
      if (b.solved !== a.solved) return b.solved - a.solved
      if (a.attempts !== b.attempts) return a.attempts - b.attempts
      return a.createdAt - b.createdAt
    }
    if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs
    if (a.attempts !== b.attempts) return a.attempts - b.attempts
    return a.createdAt - b.createdAt
  })

  return sorted.slice(0, limit)
}

function parseSnapshotEntries(mode: LeaderboardMode, val: unknown): LeaderboardEntry[] {
  const items: LeaderboardEntry[] = []
  if (Array.isArray(val)) {
    val.forEach((raw, idx) => {
      const parsed = normalizeLeaderboardEntry(`row-${idx}`, mode, raw)
      if (parsed) items.push(parsed)
    })
  } else if (val && typeof val === 'object') {
    for (const [key, raw] of Object.entries(val as Record<string, unknown>)) {
      const parsed = normalizeLeaderboardEntry(key, mode, raw)
      if (parsed) items.push(parsed)
    }
  }
  return sortLeaderboard(mode, items, LEADERBOARD_TOP_LIMIT)
}

/** Multi-tab safe per-entry localStorage read (merges v2 per-entry keys + legacy v1 array) */
export function loadLocalLeaderboard(mode: LeaderboardMode): LeaderboardEntry[] {
  try {
    const items: LeaderboardEntry[] = []
    const itemPrefix = `${LOCAL_ITEM_PREFIX}${mode}:`
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.startsWith(itemPrefix)) continue
      const raw = localStorage.getItem(key)
      if (!raw) continue
      try {
        const parsed = normalizeLeaderboardEntry(key.slice(itemPrefix.length), mode, JSON.parse(raw))
        if (parsed) items.push(parsed)
      } catch {
        // skip corrupted single entry
      }
    }

    // Legacy v1 compatibility
    const legacyRaw = localStorage.getItem(`${LOCAL_LEGACY_PREFIX}${mode}`)
    if (legacyRaw) {
      try {
        const legacy = JSON.parse(legacyRaw)
        if (Array.isArray(legacy)) {
          legacy.forEach((item, idx) => {
            const parsed = normalizeLeaderboardEntry(
              typeof item?.id === 'string' ? item.id : `legacy-${idx}`,
              mode,
              item,
            )
            if (parsed) items.push(parsed)
          })
        }
      } catch {
        // ignore corrupted legacy array
      }
    }

    return sortLeaderboard(mode, items, LEADERBOARD_TOP_LIMIT)
  } catch {
    return []
  }
}

/** Write a single entry under its own unique key (concurrent-tab safe) and propagate errors honestly */
export function saveLocalLeaderboardEntry(entry: LeaderboardEntry): boolean {
  try {
    const key = `${LOCAL_ITEM_PREFIX}${entry.mode}:${entry.id}`
    localStorage.setItem(key, JSON.stringify(entry))
    // Verify write actually persisted (catches silent quota/blocked storage)
    if (!localStorage.getItem(key)) return false
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LOCAL_CHANGE_EVENT, { detail: { mode: entry.mode } }))
    }
    return true
  } catch {
    return false
  }
}

export function subscribeLeaderboard(
  mode: LeaderboardMode,
  onChange: (snap: LeaderboardSnapshot) => void,
  opts: { forceLocal?: boolean } = {},
): () => void {
  const emitLocal = () => {
    onChange({
      entries: loadLocalLeaderboard(mode),
      source: 'local',
      loading: false,
    })
  }

  const onStorage = (ev: StorageEvent) => {
    if (!ev.key || ev.key.startsWith(`${LOCAL_ITEM_PREFIX}${mode}:`)) {
      emitLocal()
    }
  }
  const onLocalCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<{ mode?: LeaderboardMode }>).detail
    if (!detail?.mode || detail.mode === mode) emitLocal()
  }

  const db = opts.forceLocal ? null : getFirebaseDb()
  if (!db) {
    emitLocal()
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage)
      window.addEventListener(LOCAL_CHANGE_EVENT, onLocalCustom)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage)
        window.removeEventListener(LOCAL_CHANGE_EVENT, onLocalCustom)
      }
    }
  }

  // Never mislabel local entries as 'firebase' before cloud responds (P2-1)
  onChange({
    entries: [],
    source: 'firebase',
    loading: true,
  })

  let settledCloud = false
  let closed = false
  let localFallbackActive = false

  const enableLocalFallback = () => {
    if (closed || settledCloud || localFallbackActive) return
    localFallbackActive = true
    emitLocal()
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage)
      window.addEventListener(LOCAL_CHANGE_EVENT, onLocalCustom)
    }
  }

  const readTimeout =
    typeof window !== 'undefined'
      ? window.setTimeout(enableLocalFallback, CLOUD_READ_TIMEOUT_MS)
      : null

  const boardRef = ref(db, `${RTDB_LEADERBOARD_ROOT}/${mode}`)
  const unsub = onValue(
    boardRef,
    (snap) => {
      if (closed) return
      settledCloud = true
      if (readTimeout !== null) window.clearTimeout(readTimeout)
      if (localFallbackActive && typeof window !== 'undefined') {
        localFallbackActive = false
        window.removeEventListener('storage', onStorage)
        window.removeEventListener(LOCAL_CHANGE_EVENT, onLocalCustom)
      }
      const cloudEntries = parseSnapshotEntries(mode, snap.val())
      onChange({
        entries: cloudEntries,
        source: 'firebase',
        loading: false,
      })
      // Automatically upload any previously saved local records into the shared cloud TOP 10
      void syncUnsyncedLocalEntries(mode)
    },
    () => {
      if (readTimeout !== null) window.clearTimeout(readTimeout)
      enableLocalFallback()
    },
  )

  return () => {
    closed = true
    if (readTimeout !== null) window.clearTimeout(readTimeout)
    unsub()
    if (localFallbackActive && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(LOCAL_CHANGE_EVENT, onLocalCustom)
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (val) => {
        clearTimeout(id)
        resolve(val)
      },
      (err) => {
        clearTimeout(id)
        reject(err)
      },
    )
  })
}

/**
 * Automatically merge any previously local-only leaderboard entries into the shared Firebase TOP 10.
 * Idempotent via per-entry synced flag + ID deduplication in sortLeaderboard.
 */
export async function syncUnsyncedLocalEntries(mode: LeaderboardMode): Promise<number> {
  if (syncingModes.has(mode)) return 0
  const db = getFirebaseDb()
  if (!db) return 0

  const unsynced = loadLocalLeaderboard(mode).filter((entry) => !isEntrySynced(mode, entry.id))
  if (unsynced.length === 0) return 0

  syncingModes.add(mode)
  try {
    const boardRef = ref(db, `${RTDB_LEADERBOARD_ROOT}/${mode}`)
    const tx = await withTimeout(
      runTransaction(boardRef, (current) => {
        const existing = parseSnapshotEntries(mode, current)
        const merged = sortLeaderboard(mode, [...existing, ...unsynced], LEADERBOARD_TOP_LIMIT)
        return merged.map((item) =>
          unsynced.some((u) => u.id === item.id) && !item.createdAt
            ? { ...item, createdAt: serverTimestamp() }
            : item,
        )
      }),
      CLOUD_WRITE_TIMEOUT_MS,
    )
    if (tx.committed) {
      for (const entry of unsynced) {
        markEntrySynced(mode, entry.id)
      }
      return unsynced.length
    }
    return 0
  } catch {
    return 0
  } finally {
    syncingModes.delete(mode)
  }
}

export async function submitLeaderboardEntry(params: {
  runId?: string
  mode: LeaderboardMode
  name: string
  solved: number
  elapsedMs: number
  attempts: number
}): Promise<{ entry: LeaderboardEntry; source: LeaderboardSource; topTenIncluded: boolean }> {
  const cleanName = sanitizeLeaderboardName(params.name)
  if (!cleanName) {
    throw new Error('이름을 입력해 주세요.')
  }
  const solvedInt = Math.floor(params.solved)
  const attemptsInt = Math.floor(params.attempts)
  const roundedElapsed =
    params.mode === 'challenge10m' ? CHALLENGE_DURATION_MS : normalizeElapsedMs(params.elapsedMs)

  if (params.mode === 'challenge10m') {
    if (solvedInt < 1 || solvedInt > CHALLENGE_MAX_SOLVED) {
      throw new Error('1문제 이상 맞힌 기록만 등록할 수 있습니다.')
    }
    if (attemptsInt < solvedInt) {
      throw new Error('올바르지 않은 시도 횟수입니다.')
    }
  } else {
    if (solvedInt !== 3) {
      throw new Error('3문제를 모두 해결한 기록만 등록할 수 있습니다.')
    }
    if (roundedElapsed < TIMEATTACK_MIN_MS || roundedElapsed > TIMEATTACK_MAX_MS) {
      throw new Error('올바르지 않은 소요 시간입니다.')
    }
    if (attemptsInt < 3) {
      throw new Error('올바르지 않은 시도 횟수입니다.')
    }
  }

  saveSoloName(cleanName)
  const createdAt = Date.now()
  const entryId =
    params.runId?.trim() || `rec-${createdAt}-${Math.random().toString(36).slice(2, 7)}`

  const entry: LeaderboardEntry = {
    id: entryId,
    mode: params.mode,
    name: cleanName,
    solved: solvedInt,
    elapsedMs: roundedElapsed,
    attempts: attemptsInt,
    createdAt,
  }

  // Always preserve locally FIRST so offline/stalled cloud never loses the player's run (P1-3)
  const savedLocally = saveLocalLeaderboardEntry(entry)

  const db = getFirebaseDb()
  if (db) {
    try {
      const boardRef = ref(db, `${RTDB_LEADERBOARD_ROOT}/${params.mode}`)
      // Atomic Top-10-only transaction: never exposes or retains 11th+ entries in public RTDB (P1-5)
      const tx = await withTimeout(
        runTransaction(boardRef, (current) => {
          const existing = parseSnapshotEntries(params.mode, current)
          const merged = sortLeaderboard(
            params.mode,
            [...existing, entry],
            LEADERBOARD_TOP_LIMIT,
          )
          return merged.map((item) =>
            item.id === entry.id ? { ...item, createdAt: serverTimestamp() } : item,
          )
        }),
        CLOUD_WRITE_TIMEOUT_MS,
      )
      if (tx.committed) {
        markEntrySynced(params.mode, entry.id)
        const finalList = parseSnapshotEntries(params.mode, tx.snapshot.val())
        const included = finalList.some((item) => item.id === entry.id)
        return { entry, source: 'firebase', topTenIncluded: included }
      }
    } catch {
      // Cloud unavailable, permission-blocked, or timed out -> rely on verified local save
    }
  }

  // Propagate storage failure honestly instead of claiming success (P1-7)
  if (!savedLocally) {
    throw new Error('순위표 저장에 실패했습니다. 브라우저 저장 공간이나 네트워크를 확인해 주세요.')
  }

  const localTop = loadLocalLeaderboard(params.mode)
  return {
    entry,
    source: 'local',
    topTenIncluded: localTop.some((item) => item.id === entry.id),
  }
}
