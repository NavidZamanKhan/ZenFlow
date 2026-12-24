// ---------------------------------------------------------------------------
// Analytics domain types - shape of GET /api/analytics/summary/
// Every bucket is grouped by the currency the expenses were paid in; the
// client converts buckets to the display currency with its live rate table.
// ---------------------------------------------------------------------------

import type { ExpenseCategory, PaymentMethod } from '@/types/expense'
import type { CurrencyCode } from '@/lib/currency'

export interface AnalyticsBucket {
  currency: CurrencyCode
  amount: number
  transactions: number
}

export interface AnalyticsCategoryBucket extends AnalyticsBucket {
  category: ExpenseCategory
}

export interface AnalyticsMonthBucket extends AnalyticsBucket {
  /** "YYYY-MM" */
  month: string
}

export interface AnalyticsMonthCategoryBucket extends AnalyticsMonthBucket {
  category: ExpenseCategory
}

export interface AnalyticsPaymentMethodBucket extends AnalyticsBucket {
  paymentMethod: PaymentMethod
}

export interface AnalyticsDayBucket extends AnalyticsBucket {
  /** "YYYY-MM-DD" */
  date: string
}

/**
 * The largest expense of a single currency. Because raw amounts in different
 * currencies are not comparable, the server returns one candidate per currency
 * and the client picks the overall winner after converting each one.
 */
export interface AnalyticsLargestExpense {
  id: string
  title: string
  amount: number
  currency: CurrencyCode
  category: ExpenseCategory
  date: string
}

export interface AnalyticsSummary {
  range: { start: string | null; end: string | null }
  generatedAt: string
  transactions: number
  activeDays: number
  activeMonths: number
  totals: AnalyticsBucket[]
  byCategory: AnalyticsCategoryBucket[]
  byMonth: AnalyticsMonthBucket[]
  byMonthCategory: AnalyticsMonthCategoryBucket[]
  byPaymentMethod: AnalyticsPaymentMethodBucket[]
  byDay: AnalyticsDayBucket[]
  /** One entry per currency present in the range (empty when there are no expenses). */
  largestExpenses: AnalyticsLargestExpense[]
  mostActiveDay: { date: string; transactions: number } | null
}

export interface AnalyticsSummaryParams {
  /** Inclusive "YYYY-MM-DD" lower bound. */
  start?: string
  /** Inclusive "YYYY-MM-DD" upper bound. */
  end?: string
}

export interface SpendingPoint {
  key: string
  amount: number
  transactions: number
}

export interface CategoryBreakdown {
  category: ExpenseCategory
  amount: number
  percentage: number
  transactions: number
}

export interface PaymentBreakdown {
  paymentMethod: PaymentMethod
  amount: number
  percentage: number
  transactions: number
}

export interface CategoryMovement {
  category: ExpenseCategory
  amount: number
  percentage: number | null
}

export interface SpendingDay {
  date: string
  amount: number
  transactions: number
}

/** Minimal shape of the largest expense - satisfied by `Expense` and by the analytics summary. */
export interface LargestExpense {
  id: string
  title: string
  amount: number
  currency: CurrencyCode
  category: ExpenseCategory
  date: string
}

export interface InsightsAnalytics {
  total: number
  thisMonth: number
  lastMonth: number
  averageDaily: number
  averageMonthly: number
  highestCategory: { category: ExpenseCategory; amount: number } | null
  lowestCategory: CategoryBreakdown | null
  totalTransactions: number
  currentMonthTransactions: number
  monthChangePercentage: number | null
  monthlyTrend: SpendingPoint[]
  categoryBreakdown: CategoryBreakdown[]
  weeklySpending: SpendingPoint[]
  dailySpending: SpendingPoint[]
  paymentDistribution: PaymentBreakdown[]
  biggestCategoryIncrease: CategoryMovement | null
  biggestCategoryDecrease: CategoryMovement | null
  mostActiveDay: SpendingDay | null
  mostExpensiveDay: SpendingDay | null
  largestExpense: LargestExpense | null
  averageTransactionValue: number
}
