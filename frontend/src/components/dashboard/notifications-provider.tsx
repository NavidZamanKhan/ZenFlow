'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useAuth } from '@/lib/auth'
import { deriveNotifications } from '@/lib/notifications'
import {
  normalizeNotificationUserId,
  notificationReadStateStore,
} from '@/lib/notification-read-state'
import { useTasks } from '@/hooks/use-tasks'
import { useExpenses } from '@/hooks/use-expenses'
import { useBudget } from '@/hooks/use-budget'
import { useDayRange, useEvents } from '@/hooks/use-events'
import {
  fromReminderNotificationId,
  toNotification,
  useReminderNotifications,
} from '@/hooks/use-reminder-notifications'
import { useCurrency } from '@/lib/currency-context'
import type { Notification } from '@/types/notification'

type NotificationsContextValue = {
  notifications: Notification[]
  unreadCount: number
  markAsRead: (id: string) => void
  markAllAsRead: () => void
}

function sortNotifications(list: Notification[]): Notification[] {
  return [...list].sort((a, b) => {
    if (a.read !== b.read) return a.read ? 1 : -1
    return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  })
}

const NotificationsContext = createContext<NotificationsContextValue | null>(
  null,
)

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = normalizeNotificationUserId(user?.id)

  const { tasks } = useTasks()
  const { expenses } = useExpenses()
  const { budget } = useBudget()
  // Derived event reminders only look at today and tomorrow.
  const eventRange = useDayRange(0, 2)
  const { events } = useEvents(eventRange)
  const { currency, convert } = useCurrency()
  const {
    items: reminderItems,
    markRead: markReminderRead,
    markAllRead: markAllRemindersRead,
  } = useReminderNotifications()

  const getReadIdsSnapshot = useCallback(
    () => notificationReadStateStore.getSnapshot(userId),
    [userId],
  )

  const readIds = useSyncExternalStore(
    notificationReadStateStore.subscribe,
    getReadIdsSnapshot,
    notificationReadStateStore.getServerSnapshot,
  )

  // Derived (client-side) notifications: tasks, events, budget thresholds.
  // Budget alerts honour the user's configurable `warningThresholds` and are
  // evaluated after converting every amount into the display currency.
  const derived = useMemo(() => {
    if (!userId) return []
    return deriveNotifications({
      tasks,
      expenses,
      budget,
      events,
      readIds,
      currency,
      convert,
    })
  }, [userId, tasks, expenses, budget, events, readIds, currency, convert])

  // Server-side reminder notifications (fired by the scheduler).
  const reminderNotifications = useMemo(
    () => (userId ? reminderItems.map(toNotification) : []),
    [userId, reminderItems],
  )

  const notifications = useMemo(
    () => sortNotifications([...reminderNotifications, ...derived]),
    [reminderNotifications, derived],
  )

  const unreadCount = useMemo(
    () => notifications.reduce((count, item) => count + (item.read ? 0 : 1), 0),
    [notifications],
  )

  const markAsRead = useCallback((id: string) => {
    if (!userId) return
    const serverId = fromReminderNotificationId(id)
    if (serverId) {
      void markReminderRead(serverId)
      return
    }
    notificationReadStateStore.markRead(userId, [id])
  }, [userId, markReminderRead])

  const markAllAsRead = useCallback(() => {
    if (!userId) return
    void markAllRemindersRead()
    notificationReadStateStore.markRead(
      userId,
      derived.map((n) => n.id),
    )
  }, [userId, derived, markAllRemindersRead])

  const value = useMemo(
    () => ({ notifications, unreadCount, markAsRead, markAllAsRead }),
    [notifications, unreadCount, markAsRead, markAllAsRead],
  )

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  )
}

export function useNotifications() {
  const context = useContext(NotificationsContext)
  if (!context) {
    throw new Error(
      'useNotifications must be used within a NotificationsProvider',
    )
  }
  return context
}
