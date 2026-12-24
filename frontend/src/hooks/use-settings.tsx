'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { useAuth } from '@/lib/auth'
import {
  createDefaultSettings,
  type ZenFlowSettings,
} from '@/types/settings'

export function settingsStorageKey(userEmail: string): string {
  return `zenflow:settings:${userEmail}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeStoredSettings(
  stored: unknown,
  defaults: ZenFlowSettings,
): ZenFlowSettings {
  if (!isRecord(stored)) return defaults

  const storedAppearance = isRecord(stored.appearance) ? stored.appearance : {}
  const activeUiTheme =
    typeof window !== 'undefined'
      ? (localStorage.getItem('zenflow:ui-theme') as ZenFlowSettings['appearance']['theme'] | null)
      : null

  return {
    profile: isRecord(stored.profile)
      ? { ...defaults.profile, ...stored.profile }
      : defaults.profile,
    appearance: {
      ...defaults.appearance,
      ...storedAppearance,
      theme:
        activeUiTheme && ['light', 'dark', 'system'].includes(activeUiTheme)
          ? activeUiTheme
          : (storedAppearance.theme as ZenFlowSettings['appearance']['theme']) ||
            defaults.appearance.theme,
    },
    expensePreferences: isRecord(stored.expensePreferences)
      ? { ...defaults.expensePreferences, ...stored.expensePreferences }
      : defaults.expensePreferences,
  } as ZenFlowSettings
}

interface SettingsContextType {
  settings: ZenFlowSettings
  loading: boolean
  error: string | null
  reload: () => void
  updateSection: <Section extends keyof ZenFlowSettings>(
    section: Section,
    value: ZenFlowSettings[Section],
  ) => boolean
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined)

const emptySubscribe = () => () => {}
const getClientSnapshot = () => true
const getServerSnapshot = () => false

function readUserSettings(
  userEmail: string,
  fullName: string,
  fallbackDefaults: ZenFlowSettings,
): { settings: ZenFlowSettings; error: string | null } {
  if (!userEmail) {
    return { settings: fallbackDefaults, error: null }
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const defaults = createDefaultSettings(userEmail, fullName, timeZone)

  try {
    const raw = localStorage.getItem(settingsStorageKey(userEmail))
    const stored: unknown = raw ? JSON.parse(raw) : null
    return {
      settings: mergeStoredSettings(stored, defaults),
      error: null,
    }
  } catch {
    return {
      settings: defaults,
      error: 'Could not load your saved settings.',
    }
  }
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const userEmail = user?.email ?? ''
  const userFullName = user?.fullName ?? ''
  const mounted = useSyncExternalStore(emptySubscribe, getClientSnapshot, getServerSnapshot)
  const [defaultSettings] = useState<ZenFlowSettings>(() => createDefaultSettings())
  const [reloadKey, setReloadKey] = useState(0)
  const settingsKey = `${userEmail}:${userFullName}:${reloadKey}`
  const [localOverride, setLocalOverride] = useState<{
    key: string
    settings: ZenFlowSettings
  } | null>(null)

  const loaded = useMemo(() => {
    if (!mounted) {
      return { settings: defaultSettings, error: null as string | null }
    }
    void reloadKey
    return readUserSettings(userEmail, userFullName, defaultSettings)
  }, [mounted, userEmail, userFullName, reloadKey, defaultSettings])

  const settings =
    localOverride && localOverride.key === settingsKey
      ? localOverride.settings
      : loaded.settings
  const loading = !mounted
  const error = loaded.error

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1)
  }, [])

  const updateSection = useCallback(
    <Section extends keyof ZenFlowSettings>(
      section: Section,
      value: ZenFlowSettings[Section],
    ): boolean => {
      if (!userEmail) return false

      try {
        const next = { ...settings, [section]: value }
        localStorage.setItem(settingsStorageKey(userEmail), JSON.stringify(next))
        if (section === 'appearance') {
          const app = value as ZenFlowSettings['appearance']
          if (app.theme && typeof window !== 'undefined') {
            localStorage.setItem('zenflow:ui-theme', app.theme)
          }
        }
        setLocalOverride({ key: settingsKey, settings: next })
        return true
      } catch {
        return false
      }
    },
    [settings, settingsKey, userEmail],
  )

  return (
    <SettingsContext.Provider
      value={{
        settings,
        loading,
        error,
        reload,
        updateSection,
      }}
    >
      {children}
    </SettingsContext.Provider>
  )
}

export function useSettings(): SettingsContextType {
  const context = useContext(SettingsContext)
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider')
  }
  return context
}
