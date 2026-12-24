'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  apiCreateExpense,
  apiDeleteExpense,
  apiGetExpenses,
  apiUpdateExpense,
} from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { clientCache } from '@/lib/client-cache'
import { invalidateAnalyticsSummary } from '@/hooks/use-analytics-summary'
import type { Expense, ExpenseInput } from '@/types/expense'

const EMPTY_EXPENSES: Expense[] = []

/**
 * Expenses data hook.
 * Backed by Django REST API endpoints (/api/expenses/) with in-memory SWR caching.
 */
export function useExpenses() {
  const { user } = useAuth()
  const userEmail = user?.email ?? ''
  const cacheKey = userEmail ? `${userEmail}:expenses` : ''

  const [reloadKey, setReloadKey] = useState(0)
  const requestKey = cacheKey ? `${cacheKey}:${reloadKey}` : ''
  const [state, setState] = useState<{
    cacheKey: string
    expenses: Expense[]
    settledKey: string
    error: string | null
    errorKey: string
  }>(() => {
    const cached = cacheKey ? clientCache.get<Expense[]>(cacheKey) : undefined
    return {
      cacheKey,
      expenses: cached ?? EMPTY_EXPENSES,
      settledKey: cached ? `${cacheKey}:0` : '',
      error: null,
      errorKey: '',
    }
  })

  const cachedExpenses = cacheKey ? clientCache.get<Expense[]>(cacheKey) : undefined
  const expenses = !cacheKey
    ? EMPTY_EXPENSES
    : state.cacheKey === cacheKey
      ? state.expenses
      : (cachedExpenses ?? EMPTY_EXPENSES)
  const loading = !userEmail || !cacheKey
    ? true
    : cachedExpenses === undefined && state.settledKey !== requestKey
  const error = cacheKey && state.errorKey === requestKey ? state.error : null

  const applyExpenses = useCallback(
    (next: Expense[]) => {
      setState((prev) => ({
        ...prev,
        cacheKey,
        expenses: next,
        settledKey: requestKey,
      }))
    },
    [cacheKey, requestKey],
  )

  useEffect(() => {
    if (!cacheKey) return
    const unsubscribe = clientCache.subscribe(cacheKey, () => {
      const cached = clientCache.get<Expense[]>(cacheKey)
      if (cached) {
        setState((prev) => ({
          ...prev,
          cacheKey,
          expenses: cached,
          settledKey: requestKey,
        }))
      }
    })
    return unsubscribe
  }, [cacheKey, requestKey])

  useEffect(() => {
    if (!userEmail || !cacheKey) return
    let cancelled = false

    apiGetExpenses()
      .then((records) => {
        if (!cancelled) {
          clientCache.set(cacheKey, records)
          setState({
            cacheKey,
            expenses: records,
            settledKey: requestKey,
            error: null,
            errorKey: '',
          })
        }
      })
      .catch(() => {
        if (!cancelled) {
          const msg = 'Could not load your expenses.'
          setState((prev) => ({
            ...prev,
            settledKey: requestKey,
            error: msg,
            errorKey: requestKey,
          }))
          if (!clientCache.has(cacheKey)) {
            toast.error(msg)
          }
        }
      })
    return () => {
      cancelled = true
    }
  }, [userEmail, cacheKey, requestKey])

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1)
  }, [])

  const createExpense = useCallback(
    async (input: ExpenseInput) => {
      const currentList = clientCache.get<Expense[]>(cacheKey) ?? expenses
      const tempId = `temp-${crypto.randomUUID()}`
      const now = new Date().toISOString()
      const optimisticExpense: Expense = {
        id: tempId,
        title: input.title,
        amount: Number(input.amount),
        category: input.category,
        date: input.date,
        currency: input.currency || 'BDT',
        paymentMethod: input.paymentMethod,
        notes: input.notes ?? '',
        receiptImage: input.receiptImage ?? null,
        isRecurring: input.isRecurring ?? false,
        recurringInterval: input.recurringInterval || null,
        tags: input.tags ?? [],
        createdAt: now,
        updatedAt: now,
      }

      // Optimistic 0ms insert
      const optimisticList = [optimisticExpense, ...currentList]
      clientCache.set(cacheKey, optimisticList)
      applyExpenses(optimisticList)
      toast.success('Expense added')

      // Fire network request in background
      apiCreateExpense(input)
        .then((created) => {
          const current = clientCache.get<Expense[]>(cacheKey) ?? optimisticList
          const syncedList = current.map((e) => (e.id === tempId ? created : e))
          clientCache.set(cacheKey, syncedList)
          applyExpenses(syncedList)
          invalidateAnalyticsSummary(userEmail)
        })
        .catch(() => {
          // Rollback
          const current = clientCache.get<Expense[]>(cacheKey) ?? optimisticList
          const rolledBackList = current.filter((e) => e.id !== tempId)
          clientCache.set(cacheKey, rolledBackList)
          applyExpenses(rolledBackList)
          toast.error('Could not add the expense.')
        })

      return true
    },
    [cacheKey, expenses, userEmail, applyExpenses],
  )

  const updateExpense = useCallback(
    async (id: string, patch: Partial<ExpenseInput>) => {
      const currentList = clientCache.get<Expense[]>(cacheKey) ?? expenses
      const originalExpense = currentList.find((e) => e.id === id)
      if (!originalExpense) return false

      // Optimistic 0ms update
      const now = new Date().toISOString()
      const optimisticList = currentList.map((e) =>
        e.id === id
          ? {
              ...e,
              ...patch,
              amount: patch.amount !== undefined ? Number(patch.amount) : e.amount,
              updatedAt: now,
            }
          : e,
      )
      clientCache.set(cacheKey, optimisticList)
      applyExpenses(optimisticList)
      toast.success('Expense updated')

      // Fire network request in background
      apiUpdateExpense(id, patch)
        .then((updated) => {
          const current = clientCache.get<Expense[]>(cacheKey) ?? optimisticList
          const syncedList = current.map((e) => (e.id === id ? updated : e))
          clientCache.set(cacheKey, syncedList)
          applyExpenses(syncedList)
          invalidateAnalyticsSummary(userEmail)
        })
        .catch(() => {
          // Rollback
          const current = clientCache.get<Expense[]>(cacheKey) ?? optimisticList
          const rolledBackList = current.map((e) => (e.id === id ? originalExpense : e))
          clientCache.set(cacheKey, rolledBackList)
          applyExpenses(rolledBackList)
          toast.error('Could not update the expense.')
        })

      return true
    },
    [cacheKey, expenses, userEmail, applyExpenses],
  )

  const deleteExpense = useCallback(
    async (id: string) => {
      const currentList = clientCache.get<Expense[]>(cacheKey) ?? expenses
      const originalExpense = currentList.find((e) => e.id === id)
      if (!originalExpense) return false

      // Optimistic 0ms delete
      const optimisticList = currentList.filter((e) => e.id !== id)
      clientCache.set(cacheKey, optimisticList)
      applyExpenses(optimisticList)
      toast.success('Expense deleted')

      apiDeleteExpense(id)
        .then(() => invalidateAnalyticsSummary(userEmail))
        .catch(() => {
          // Rollback
          const current = clientCache.get<Expense[]>(cacheKey) ?? optimisticList
          const rolledBackList = [...current, originalExpense]
          clientCache.set(cacheKey, rolledBackList)
          applyExpenses(rolledBackList)
          toast.error('Could not delete the expense.')
        })

      return true
    },
    [cacheKey, expenses, userEmail, applyExpenses],
  )

  return {
    expenses,
    loading,
    error,
    reload,
    createExpense,
    updateExpense,
    deleteExpense,
  }
}

