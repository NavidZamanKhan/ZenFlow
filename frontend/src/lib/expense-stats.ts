import { todayISODate } from '@/lib/dates'
import type { CurrencyCode } from '@/lib/currency'
import type { Expense } from '@/types/expense'

export type ExpenseConverter = (amount: number, currency?: CurrencyCode) => number

function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7)
}

function currentMonthKey(): string {
  return monthKey(todayISODate())
}

export function getExpenseAmount(expense: Expense, convertFn?: ExpenseConverter): number {
  return convertFn ? convertFn(expense.amount, expense.currency) : expense.amount
}

export function sumAmounts(expenses: Expense[], convertFn?: ExpenseConverter): number {
  return expenses.reduce((sum, expense) => sum + getExpenseAmount(expense, convertFn), 0)
}

export function totalExpenses(expenses: Expense[], convertFn?: ExpenseConverter): number {
  return sumAmounts(expenses, convertFn)
}

export function todaysSpending(expenses: Expense[], convertFn?: ExpenseConverter): number {
  const today = todayISODate()
  return sumAmounts(expenses.filter((expense) => expense.date === today), convertFn)
}

export function monthlySpending(expenses: Expense[], month = currentMonthKey(), convertFn?: ExpenseConverter): number {
  return sumAmounts(expenses.filter((expense) => monthKey(expense.date) === month), convertFn)
}
