import { EXPENSE_CATEGORIES, type ExpenseCategory } from '@/types/expense'
import type { Budget, BudgetValues } from '@/types/budget'
import {
  isValidExchangeRate,
  tryConvertAmount,
  type CurrencyCode,
} from '@/lib/currency'

export type ExchangeRatesMap = Partial<Record<CurrencyCode, number>>

export type BudgetUpdateFailureReason =
  | 'invalid_amount'
  | 'unavailable_exchange_rate'

export type BudgetAmountConversionResult =
  | {
      ok: true
      amount: number
      converted: boolean
    }
  | {
      ok: false
      reason: BudgetUpdateFailureReason
    }

export type BudgetUpdateResolution =
  | {
      ok: true
      storageCurrency: CurrencyCode
      storedAmount: number
      converted: boolean
      patch: Partial<BudgetValues>
      optimisticBudget: Budget
    }
  | {
      ok: false
      reason: BudgetUpdateFailureReason
    }

export interface DisplayBudgetValues {
  monthlyTotal: number
  categoryBudgets: Record<ExpenseCategory, number>
  conversionAvailable: boolean
}

const DEFAULT_STORAGE_CURRENCY: CurrencyCode = 'BDT'

function isValidNonNegativeAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * Rounds a converted monetary amount to 2 decimal places so it conforms to
 * the backend's DecimalField(max_digits=12, decimal_places=2) constraint.
 */
export function roundBudgetAmount(amount: number): number {
  if (amount === 0) return 0
  return Math.round((amount + Number.EPSILON) * 100) / 100
}

/**
 * Returns true when the budget already stores at least one positive monetary
 * limit (monthly total or any category budget).
 */
export function hasStoredBudgetValues(
  budget: Pick<Budget, 'monthlyTotal' | 'categoryBudgets'>,
): boolean {
  if (
    typeof budget.monthlyTotal === 'number' &&
    Number.isFinite(budget.monthlyTotal) &&
    budget.monthlyTotal > 0
  ) {
    return true
  }

  const categories = budget.categoryBudgets ?? {}
  return Object.values(categories).some(
    (amount) => typeof amount === 'number' && Number.isFinite(amount) && amount > 0,
  )
}

/**
 * Resolves the currency that a budget update should be persisted in.
 *
 * - Existing non-empty budgets always keep their stored currency so editing
 *   a single field while viewing another display currency never re-labels
 *   untouched stored amounts.
 * - Brand-new/empty budgets (monthlyTotal === 0 and all categoryBudgets === 0)
 *   initialize their stored currency to the active display currency.
 */
export function resolveBudgetStorageCurrency(
  budget: Pick<Budget, 'monthlyTotal' | 'categoryBudgets' | 'currency'>,
  inputCurrency: CurrencyCode,
): CurrencyCode {
  if (hasStoredBudgetValues(budget)) {
    return budget.currency || DEFAULT_STORAGE_CURRENCY
  }
  return inputCurrency
}

/**
 * Validates and converts a single user-entered budget amount into the budget's
 * storage currency. Skips conversion and rounding completely when currencies match.
 */
export function convertBudgetAmountForStorage(
  amount: number,
  inputCurrency: CurrencyCode,
  storageCurrency: CurrencyCode,
  rates: ExchangeRatesMap | null | undefined,
): BudgetAmountConversionResult {
  if (!isValidNonNegativeAmount(amount)) {
    return { ok: false, reason: 'invalid_amount' }
  }

  if (inputCurrency === storageCurrency) {
    return { ok: true, amount, converted: false }
  }

  const converted = tryConvertAmount(amount, storageCurrency, rates, inputCurrency)
  if (converted === null || converted < 0) {
    return { ok: false, reason: 'unavailable_exchange_rate' }
  }

  return {
    ok: true,
    amount: roundBudgetAmount(converted),
    converted: true,
  }
}

/**
 * Computes the safe API patch and optimistic Budget state for updating
 * monthlyTotal without mutating or corrupting untouched budget fields.
 */
export function resolveMonthlyTotalUpdate(params: {
  budget: Budget
  amount: number
  inputCurrency: CurrencyCode
  rates: ExchangeRatesMap | null | undefined
  now?: string
}): BudgetUpdateResolution {
  const { budget, amount, inputCurrency, rates, now } = params
  const storageCurrency = resolveBudgetStorageCurrency(budget, inputCurrency)
  const conversion = convertBudgetAmountForStorage(
    amount,
    inputCurrency,
    storageCurrency,
    rates,
  )

  if (!conversion.ok) {
    return conversion
  }

  const patch: Partial<BudgetValues> = {
    monthlyTotal: conversion.amount,
    currency: storageCurrency,
  }

  const optimisticBudget: Budget = {
    ...budget,
    monthlyTotal: conversion.amount,
    currency: storageCurrency,
    updatedAt: now ?? new Date().toISOString(),
  }

  return {
    ok: true,
    storageCurrency,
    storedAmount: conversion.amount,
    converted: conversion.converted,
    patch,
    optimisticBudget,
  }
}

/**
 * Computes the safe API patch and optimistic Budget state for updating a single
 * category budget without mutating or corrupting monthlyTotal, other categories,
 * warningThresholds, or the stored currency of an existing budget.
 */
export function resolveCategoryBudgetUpdate(params: {
  budget: Budget
  category: ExpenseCategory
  amount: number
  inputCurrency: CurrencyCode
  rates: ExchangeRatesMap | null | undefined
  now?: string
}): BudgetUpdateResolution {
  const { budget, category, amount, inputCurrency, rates, now } = params
  const storageCurrency = resolveBudgetStorageCurrency(budget, inputCurrency)
  const conversion = convertBudgetAmountForStorage(
    amount,
    inputCurrency,
    storageCurrency,
    rates,
  )

  if (!conversion.ok) {
    return conversion
  }

  const mergedCategories: Record<ExpenseCategory, number> = {
    ...budget.categoryBudgets,
    [category]: conversion.amount,
  }

  const patch: Partial<BudgetValues> = {
    categoryBudgets: mergedCategories,
    currency: storageCurrency,
  }

  const optimisticBudget: Budget = {
    ...budget,
    categoryBudgets: mergedCategories,
    currency: storageCurrency,
    updatedAt: now ?? new Date().toISOString(),
  }

  return {
    ok: true,
    storageCurrency,
    storedAmount: conversion.amount,
    converted: conversion.converted,
    patch,
    optimisticBudget,
  }
}

/**
 * Converts a stored budget into the active display currency for rendering.
 * Never mutates the stored budget and refuses silent fallback to rate = 1
 * when exchange rates are unavailable or invalid.
 */
export function getDisplayBudgetValues(
  budget: Pick<Budget, 'monthlyTotal' | 'categoryBudgets' | 'currency'>,
  displayCurrency: CurrencyCode,
  rates: ExchangeRatesMap | null | undefined,
): DisplayBudgetValues {
  const storedCurrency = budget.currency || DEFAULT_STORAGE_CURRENCY
  const categoryBudgets = {} as Record<ExpenseCategory, number>

  if (storedCurrency === displayCurrency) {
    for (const category of EXPENSE_CATEGORIES) {
      const raw = budget.categoryBudgets?.[category] ?? 0
      categoryBudgets[category] = isValidNonNegativeAmount(raw) ? raw : 0
    }
    return {
      monthlyTotal: isValidNonNegativeAmount(budget.monthlyTotal) ? budget.monthlyTotal : 0,
      categoryBudgets,
      conversionAvailable: true,
    }
  }

  const ratesReady =
    Boolean(rates) &&
    isValidExchangeRate(rates?.[storedCurrency]) &&
    isValidExchangeRate(rates?.[displayCurrency])

  if (!ratesReady) {
    for (const category of EXPENSE_CATEGORIES) {
      categoryBudgets[category] = 0
    }
    return {
      monthlyTotal: 0,
      categoryBudgets,
      conversionAvailable: false,
    }
  }

  const rawMonthly = isValidNonNegativeAmount(budget.monthlyTotal) ? budget.monthlyTotal : 0
  const displayMonthly =
    rawMonthly > 0
      ? (tryConvertAmount(rawMonthly, displayCurrency, rates, storedCurrency) ?? 0)
      : 0

  for (const category of EXPENSE_CATEGORIES) {
    const raw = budget.categoryBudgets?.[category] ?? 0
    const safeRaw = isValidNonNegativeAmount(raw) ? raw : 0
    categoryBudgets[category] =
      safeRaw > 0
        ? (tryConvertAmount(safeRaw, displayCurrency, rates, storedCurrency) ?? 0)
        : 0
  }

  return {
    monthlyTotal: displayMonthly,
    categoryBudgets,
    conversionAvailable: true,
  }
}
