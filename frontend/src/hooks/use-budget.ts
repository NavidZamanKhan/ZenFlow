'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '@/lib/auth'
import {
  apiGetBudget,
  apiRecordThresholdAlerts,
  apiUpdateBudget,
} from '@/lib/api'
import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@/types/expense'
import {
  DEFAULT_BUDGET_THRESHOLDS,
  type Budget,
  type ThresholdAlert,
} from '@/types/budget'

import type { CurrencyCode } from '@/lib/currency'
import { useCurrency } from '@/lib/currency-context'
import { clientCache } from '@/lib/client-cache'
import {
  getDisplayBudgetValues,
  hasStoredBudgetValues,
  resolveCategoryBudgetUpdate,
  resolveMonthlyTotalUpdate,
} from '@/lib/budget-currency'

function emptyCategoryBudgets(): Record<ExpenseCategory, number> {
  return Object.fromEntries(
    EXPENSE_CATEGORIES.map((category) => [category, 0]),
  ) as Record<ExpenseCategory, number>
}

function createDefaultBudget(): Budget {
  const now = new Date().toISOString()
  return {
    monthlyTotal: 0,
    currency: 'BDT',
    categoryBudgets: emptyCategoryBudgets(),
    warningThresholds: [...DEFAULT_BUDGET_THRESHOLDS],
    alertedThresholds: {},
    createdAt: now,
    updatedAt: now,
  }
}

export const THRESHOLD_MIN = 1
export const THRESHOLD_MAX = 200

/** Integer percentages in [1, 200], de-duplicated and sorted ascending. */
export function normalizeThresholds(values: number[]): number[] {
  const cleaned = values
    .map((value) => Math.round(Number(value)))
    .filter((value) => Number.isFinite(value) && value >= THRESHOLD_MIN && value <= THRESHOLD_MAX)
  return Array.from(new Set(cleaned)).sort((a, b) => a - b)
}

/**
 * User-scoped budget persistence boundary connected to ZenFlow backend API with in-memory SWR caching.
 */
export function useBudget() {
  const { user } = useAuth()
  const userEmail = user?.email ?? ''
  const cacheKey = userEmail ? `${userEmail}:budget` : ''
  const { currency: activeCurrency, rates } = useCurrency()

  const [defaultBudget] = useState<Budget>(() => createDefaultBudget())
  const [reloadKey, setReloadKey] = useState(0)
  const requestKey = cacheKey ? `${cacheKey}:${reloadKey}` : ''
  const [state, setState] = useState<{
    cacheKey: string
    budget: Budget
    settledKey: string
    error: string | null
    errorKey: string
  }>(() => {
    const cached = cacheKey ? clientCache.get<Budget>(cacheKey) : undefined
    return {
      cacheKey,
      budget: cached ?? defaultBudget,
      settledKey: cached ? `${cacheKey}:0` : '',
      error: null,
      errorKey: '',
    }
  })

  const cachedBudget = cacheKey ? clientCache.get<Budget>(cacheKey) : undefined
  const budget = !cacheKey
    ? defaultBudget
    : state.cacheKey === cacheKey
      ? state.budget
      : (cachedBudget ?? defaultBudget)
  const loading = !user || !cacheKey
    ? false
    : cachedBudget === undefined && state.settledKey !== requestKey
  const error = cacheKey && state.errorKey === requestKey ? state.error : null

  const budgetRef = useRef(budget)

  useEffect(() => {
    budgetRef.current = budget
  }, [budget])

  const applyBudget = useCallback(
    (next: Budget) => {
      budgetRef.current = next
      setState((prev) => ({
        ...prev,
        cacheKey,
        budget: next,
        settledKey: requestKey,
      }))
    },
    [cacheKey, requestKey],
  )

  useEffect(() => {
    if (!cacheKey) return
    const unsubscribe = clientCache.subscribe(cacheKey, () => {
      const cached = clientCache.get<Budget>(cacheKey)
      if (cached) {
        budgetRef.current = cached
        setState((prev) => ({
          ...prev,
          cacheKey,
          budget: cached,
          settledKey: requestKey,
        }))
      }
    })
    return unsubscribe
  }, [cacheKey, requestKey])

  useEffect(() => {
    if (!user || !cacheKey) return

    let cancelled = false

    apiGetBudget()
      .then((fetchedBudget) => {
        if (cancelled) return
        clientCache.set(cacheKey, fetchedBudget)
        budgetRef.current = fetchedBudget
        setState({
          cacheKey,
          budget: fetchedBudget,
          settledKey: requestKey,
          error: null,
          errorKey: '',
        })
      })
      .catch(() => {
        if (cancelled) return
        setState((prev) => ({
          ...prev,
          settledKey: requestKey,
          error: 'Could not load your budget.',
          errorKey: requestKey,
        }))
      })

    return () => {
      cancelled = true
    }
  }, [user, cacheKey, requestKey])

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1)
  }, [])

  const setMonthlyTotal = useCallback(
    async (monthlyTotal: number, currency?: CurrencyCode): Promise<boolean> => {
      const originalBudget = budgetRef.current
      const inputCurrency = currency ?? activeCurrency
      const resolved = resolveMonthlyTotalUpdate({
        budget: originalBudget,
        amount: monthlyTotal,
        inputCurrency,
        rates,
      })

      if (!resolved.ok) {
        return false
      }

      // Optimistic 0ms update
      if (cacheKey) clientCache.set(cacheKey, resolved.optimisticBudget)
      applyBudget(resolved.optimisticBudget)

      try {
        const updated = await apiUpdateBudget(resolved.patch)
        if (cacheKey) clientCache.set(cacheKey, updated)
        applyBudget(updated)
        return true
      } catch {
        // Rollback
        if (cacheKey) clientCache.set(cacheKey, originalBudget)
        applyBudget(originalBudget)
        return false
      }
    },
    [cacheKey, activeCurrency, rates, applyBudget],
  )

  const setCategoryBudget = useCallback(
    async (category: ExpenseCategory, amount: number, currency?: CurrencyCode): Promise<boolean> => {
      const originalBudget = budgetRef.current
      const inputCurrency = currency ?? activeCurrency
      const resolved = resolveCategoryBudgetUpdate({
        budget: originalBudget,
        category,
        amount,
        inputCurrency,
        rates,
      })

      if (!resolved.ok) {
        return false
      }

      // Optimistic 0ms update
      if (cacheKey) clientCache.set(cacheKey, resolved.optimisticBudget)
      applyBudget(resolved.optimisticBudget)

      try {
        const updated = await apiUpdateBudget(resolved.patch)
        if (cacheKey) clientCache.set(cacheKey, updated)
        applyBudget(updated)
        return true
      } catch {
        // Rollback
        if (cacheKey) clientCache.set(cacheKey, originalBudget)
        applyBudget(originalBudget)
        return false
      }
    },
    [cacheKey, activeCurrency, rates, applyBudget],
  )

  const setWarningThresholds = useCallback(
    async (thresholds: number[]): Promise<boolean> => {
      const normalized = normalizeThresholds(thresholds)
      if (normalized.length === 0) return false

      const originalBudget = budgetRef.current
      const optimisticBudget: Budget = {
        ...originalBudget,
        warningThresholds: normalized,
        updatedAt: new Date().toISOString(),
      }

      // Optimistic 0ms update
      if (cacheKey) clientCache.set(cacheKey, optimisticBudget)
      applyBudget(optimisticBudget)

      try {
        const updated = await apiUpdateBudget({ warningThresholds: normalized })
        if (cacheKey) clientCache.set(cacheKey, updated)
        applyBudget(updated)
        return true
      } catch {
        // Rollback
        if (cacheKey) clientCache.set(cacheKey, originalBudget)
        applyBudget(originalBudget)
        return false
      }
    },
    [cacheKey, applyBudget],
  )

  const recordThresholdAlerts = useCallback(
    async (
      month: string,
      alerts: ThresholdAlert[],
    ): Promise<ThresholdAlert[]> => {
      if (alerts.length === 0) return []

      try {
        const res = await apiRecordThresholdAlerts(month, alerts)
        if (res.recorded.length > 0) {
          const freshBudget = await apiGetBudget()
          if (cacheKey) clientCache.set(cacheKey, freshBudget)
          applyBudget(freshBudget)
        }
        return res.recorded
      } catch {
        return []
      }
    },
    [cacheKey, applyBudget],
  )

  const displayValues = useMemo(
    () => getDisplayBudgetValues(budget, activeCurrency, rates),
    [budget, activeCurrency, rates],
  )

  const displayMonthlyTotal = displayValues.monthlyTotal
  const displayCategoryBudgets = displayValues.categoryBudgets
  const hasBudget = hasStoredBudgetValues(budget)

  return {
    budget,
    displayMonthlyTotal,
    displayCategoryBudgets,
    hasBudget,
    loading,
    error,
    reload,
    setMonthlyTotal,
    setCategoryBudget,
    setWarningThresholds,
    recordThresholdAlerts,
  }
}
