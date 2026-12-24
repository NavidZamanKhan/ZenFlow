/**
 * Per-user persisted read-state helpers for client-derived notifications.
 *
 * Read state is scoped by the authenticated user's opaque `user.id` UUID
 * (`zenflow:read_notifications:<userId>`) so switching accounts on a shared
 * browser never leaks another user's read state and no auth tokens or email
 * addresses are stored in localStorage keys.
 */

export const LEGACY_NOTIFICATION_READ_STORAGE_KEY = 'zenflow:read_notifications'
export const NOTIFICATION_READ_STORAGE_PREFIX = 'zenflow:read_notifications:'

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const EMPTY_READ_IDS: ReadonlySet<string> = new Set()

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * Normalizes an authenticated user ID for storage scoping.
 * Returns `null` when anonymous / unauthenticated.
 */
export function normalizeNotificationUserId(
  userId: string | null | undefined,
): string | null {
  if (typeof userId !== 'string') return null
  const trimmed = userId.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Returns the user-scoped localStorage key for derived notification read IDs,
 * or `null` when no authenticated user ID is present.
 */
export function getNotificationReadStorageKey(
  userId: string | null | undefined,
): string | null {
  const normalized = normalizeNotificationUserId(userId)
  return normalized ? `${NOTIFICATION_READ_STORAGE_PREFIX}${normalized}` : null
}

function readRawStoredReadIds(
  userId: string | null | undefined,
  storage: StorageLike | null,
): string | null {
  const key = getNotificationReadStorageKey(userId)
  if (!key || !storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function parseStoredReadIds(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    const ids = new Set<string>()
    for (const item of parsed) {
      if (typeof item === 'string' && item.length > 0) {
        ids.add(item)
      }
    }
    return ids
  } catch {
    return new Set()
  }
}

/**
 * Loads the persisted derived-notification read IDs for a specific user.
 *
 * - Returns an empty Set when `userId` is null/empty (logged out / anonymous).
 * - Never reads or inherits the legacy unscoped `zenflow:read_notifications` key.
 * - Safely ignores malformed JSON, non-string entries, and storage errors.
 */
export function loadNotificationReadIds(
  userId: string | null | undefined,
  storage: StorageLike | null = getDefaultStorage(),
): Set<string> {
  const raw = readRawStoredReadIds(userId, storage)
  return parseStoredReadIds(raw)
}

/**
 * Persists derived-notification read IDs under the user-scoped key.
 *
 * - No-ops and returns `false` when `userId` is null/empty (anonymous state is
 *   never persisted).
 * - Returns `true` when successfully persisted, `false` on skip or storage error.
 */
export function saveNotificationReadIds(
  userId: string | null | undefined,
  ids: Iterable<string>,
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  const key = getNotificationReadStorageKey(userId)
  if (!key || !storage) return false
  try {
    const uniqueIds: string[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
        seen.add(id)
        uniqueIds.push(id)
      }
    }
    storage.setItem(key, JSON.stringify(uniqueIds))
    return true
  } catch {
    // Ignore storage quota or restricted-mode errors
    return false
  }
}

/**
 * Pure helper that marks one or more notification IDs as read for `userId`,
 * persisting to the user-scoped key and returning the resulting Set.
 *
 * When `userId` is null/empty, returns an empty Set and never writes to storage.
 */
export function markNotificationIdsRead(
  userId: string | null | undefined,
  currentReadIds: ReadonlySet<string>,
  idsToMark: Iterable<string>,
  storage: StorageLike | null = getDefaultStorage(),
): Set<string> {
  const normalized = normalizeNotificationUserId(userId)
  if (!normalized) return new Set()

  const next = new Set(currentReadIds)
  let changed = false
  for (const id of idsToMark) {
    if (typeof id === 'string' && id.length > 0 && !next.has(id)) {
      next.add(id)
      changed = true
    }
  }

  if (changed) {
    saveNotificationReadIds(normalized, next, storage)
  }

  return next
}

/**
 * Removes the deprecated unscoped `zenflow:read_notifications` key if present,
 * leaving all user-scoped `zenflow:read_notifications:<userId>` keys intact.
 */
export function clearLegacyNotificationReadStorage(
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return
  try {
    storage.removeItem(LEGACY_NOTIFICATION_READ_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export interface NotificationReadStateStore {
  /** Returns a referentially stable read-ID snapshot for `userId` (empty when logged out). */
  getSnapshot: (userId: string | null | undefined) => ReadonlySet<string>
  /** SSR snapshot (always empty to match server rendering and avoid hydration mismatches). */
  getServerSnapshot: () => ReadonlySet<string>
  /** Marks notification IDs read for `userId`, persisting to user-scoped storage. */
  markRead: (
    userId: string | null | undefined,
    idsToMark: Iterable<string>,
  ) => ReadonlySet<string>
  /**
   * Clears in-memory user-specific read state immediately (e.g. on logout or
   * account switch) without deleting any persisted per-user storage entries.
   */
  clearMemory: () => void
  /** Subscribes to store updates (and cross-tab storage events when enabled). */
  subscribe: (listener: () => void) => () => void
}

export interface CreateNotificationReadStateStoreOptions {
  storage?: StorageLike | null
  getStorage?: () => StorageLike | null
  listenToStorageEvents?: boolean
}

/**
 * Creates an external store for `useSyncExternalStore` backed by user-scoped
 * storage, with immediate in-memory isolation on logout and account switches.
 */
export function createNotificationReadStateStore(
  options: CreateNotificationReadStateStoreOptions = {},
): NotificationReadStateStore {
  const resolveStorage = (): StorageLike | null => {
    if (options.getStorage) return options.getStorage()
    if ('storage' in options) return options.storage ?? null
    return getDefaultStorage()
  }

  let activeUserId: string | null = null
  let activeRaw: string | null | undefined = undefined
  let activeIds: ReadonlySet<string> = EMPTY_READ_IDS
  const listeners = new Set<() => void>()
  let storageEventHandler: ((event: StorageEvent) => void) | null = null

  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  const resetMemoryState = () => {
    activeUserId = null
    activeRaw = undefined
    activeIds = EMPTY_READ_IDS
  }

  const getSnapshot = (
    userId: string | null | undefined,
  ): ReadonlySet<string> => {
    const normalized = normalizeNotificationUserId(userId)
    if (!normalized) {
      if (activeUserId !== null || activeIds.size > 0) {
        resetMemoryState()
      }
      return EMPTY_READ_IDS
    }

    const storage = resolveStorage()
    const raw = readRawStoredReadIds(normalized, storage)

    if (activeUserId === normalized && activeRaw === raw) {
      return activeIds
    }

    const parsed = parseStoredReadIds(raw)
    activeUserId = normalized
    activeRaw = raw
    activeIds = parsed.size > 0 ? parsed : EMPTY_READ_IDS
    return activeIds
  }

  const getServerSnapshot = (): ReadonlySet<string> => EMPTY_READ_IDS

  const markRead = (
    userId: string | null | undefined,
    idsToMark: Iterable<string>,
  ): ReadonlySet<string> => {
    const normalized = normalizeNotificationUserId(userId)
    if (!normalized) {
      clearMemory()
      return EMPTY_READ_IDS
    }

    const storage = resolveStorage()
    const current = getSnapshot(normalized)
    const next = markNotificationIdsRead(normalized, current, idsToMark, storage)
    if (next.size === current.size) {
      return current
    }

    activeUserId = normalized
    activeIds = next
    // Sync activeRaw with whatever storage currently holds so even if storage
    // writes threw (e.g. quota exceeded), in-memory read state stays intact
    // for this user during the current session without leaking to other users.
    activeRaw = readRawStoredReadIds(normalized, storage)
    emit()
    return activeIds
  }

  const clearMemory = () => {
    const hadState = activeUserId !== null || activeIds.size > 0
    resetMemoryState()
    if (hadState) {
      emit()
    }
  }

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)

    if (
      options.listenToStorageEvents &&
      typeof window !== 'undefined' &&
      !storageEventHandler
    ) {
      storageEventHandler = (event: StorageEvent) => {
        if (
          event.key === null ||
          event.key.startsWith(NOTIFICATION_READ_STORAGE_PREFIX)
        ) {
          emit()
        }
      }
      window.addEventListener('storage', storageEventHandler)
    }

    return () => {
      listeners.delete(listener)
      if (
        listeners.size === 0 &&
        storageEventHandler &&
        typeof window !== 'undefined'
      ) {
        window.removeEventListener('storage', storageEventHandler)
        storageEventHandler = null
      }
    }
  }

  return {
    getSnapshot,
    getServerSnapshot,
    markRead,
    clearMemory,
    subscribe,
  }
}

export const notificationReadStateStore = createNotificationReadStateStore({
  getStorage: getDefaultStorage,
  listenToStorageEvents: true,
})
