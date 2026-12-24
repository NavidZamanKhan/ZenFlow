import assert from 'node:assert/strict'
import {
  buildInsightsFromSummary,
  monthDateRange,
  selectLargestExpense,
  summarizeCategorySpending,
} from './insights-from-summary.ts'

// ---------------------------------------------------------------------------
// Test Helpers
// ---------------------------------------------------------------------------

/** Deterministic FX table expressed per 1 USD (display currency = BDT). */
const RATES_TO_BDT = {
  BDT: 1,
  USD: 120,
  EUR: 130,
  GBP: 150,
}

function convertToBDT(amount, currency = 'BDT') {
  const rate = RATES_TO_BDT[currency]
  if (!rate) throw new Error(`Unexpected test currency: ${currency}`)
  return amount * rate
}

function makeEmptySummary(overrides = {}) {
  return {
    range: { start: null, end: null },
    generatedAt: '2026-03-20T00:00:00Z',
    transactions: 0,
    activeDays: 0,
    activeMonths: 0,
    totals: [],
    byCategory: [],
    byMonth: [],
    byMonthCategory: [],
    byPaymentMethod: [],
    byDay: [],
    largestExpenses: [],
    mostActiveDay: null,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// 1. Empty summary
// ---------------------------------------------------------------------------

function testEmptySummary() {
  console.log('Testing empty summary...')

  const result = buildInsightsFromSummary(
    makeEmptySummary(),
    convertToBDT,
    '2026-03-10',
  )

  assert.equal(result.total, 0)
  assert.equal(result.thisMonth, 0)
  assert.equal(result.lastMonth, 0)
  assert.equal(result.averageDaily, 0)
  assert.equal(result.averageMonthly, 0)
  assert.equal(result.highestCategory, null)
  assert.equal(result.lowestCategory, null)
  assert.equal(result.totalTransactions, 0)
  assert.equal(result.currentMonthTransactions, 0)
  assert.equal(result.monthChangePercentage, 0)
  assert.deepEqual(result.monthlyTrend, [])
  assert.deepEqual(result.categoryBreakdown, [])
  assert.deepEqual(result.paymentDistribution, [])
  assert.equal(result.biggestCategoryIncrease, null)
  assert.equal(result.biggestCategoryDecrease, null)
  assert.equal(result.mostActiveDay, null)
  assert.equal(result.mostExpensiveDay, null)
  assert.equal(result.largestExpense, null)
  assert.equal(result.averageTransactionValue, 0)

  assert.equal(result.weeklySpending.length, 7)
  assert.equal(result.weeklySpending[0].key, '2026-03-04')
  assert.equal(result.weeklySpending[6].key, '2026-03-10')
  assert.ok(result.weeklySpending.every((p) => p.amount === 0 && p.transactions === 0))

  assert.equal(result.dailySpending.length, 10)
  assert.equal(result.dailySpending[0].key, '2026-03-01')
  assert.equal(result.dailySpending[9].key, '2026-03-10')
  assert.ok(result.dailySpending.every((p) => p.amount === 0 && p.transactions === 0))

  console.log('✓ Empty summary tests passed')
}

// ---------------------------------------------------------------------------
// 2. Multiple categories, percentage share, sorting & payment distribution
// ---------------------------------------------------------------------------

function testCategoriesSortingAndPercentages() {
  console.log('Testing multiple categories, sorting, and percentage shares...')

  const summary = makeEmptySummary({
    transactions: 6,
    activeDays: 3,
    activeMonths: 1,
    byCategory: [
      { category: 'Transportation', currency: 'BDT', amount: 300, transactions: 2 },
      { category: 'Food', currency: 'BDT', amount: 500, transactions: 3 },
      { category: 'Bills', currency: 'BDT', amount: 200, transactions: 1 },
      { category: 'Others', currency: 'BDT', amount: 0, transactions: 0 },
    ],
    byPaymentMethod: [
      { paymentMethod: 'Cash', currency: 'BDT', amount: 250, transactions: 2 },
      { paymentMethod: 'Card', currency: 'BDT', amount: 750, transactions: 4 },
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-03-15')

  assert.equal(result.total, 1000)
  assert.equal(result.categoryBreakdown.length, 3, 'Zero-amount categories must be omitted')
  assert.deepEqual(
    result.categoryBreakdown.map((item) => item.category),
    ['Food', 'Transportation', 'Bills'],
  )
  assert.equal(result.categoryBreakdown[0].percentage, 50)
  assert.equal(result.categoryBreakdown[0].transactions, 3)
  assert.equal(result.categoryBreakdown[1].percentage, 30)
  assert.equal(result.categoryBreakdown[2].percentage, 20)

  assert.deepEqual(result.highestCategory, { category: 'Food', amount: 500 })
  assert.equal(result.lowestCategory?.category, 'Bills')
  assert.equal(result.lowestCategory?.amount, 200)

  assert.deepEqual(
    result.paymentDistribution.map((p) => ({
      method: p.paymentMethod,
      amount: p.amount,
      percentage: p.percentage,
    })),
    [
      { method: 'Card', amount: 750, percentage: 75 },
      { method: 'Cash', amount: 250, percentage: 25 },
    ],
  )

  assert.equal(result.averageTransactionValue, 1000 / 6)
  assert.equal(result.averageDaily, 1000 / 3)
  assert.equal(result.averageMonthly, 1000)

  console.log('✓ Category breakdown & sorting tests passed')
}

// ---------------------------------------------------------------------------
// 3. Multiple months, monthlyTrend ordering & monthChangePercentage
// ---------------------------------------------------------------------------

function testMonthlyTrendAndMonthChange() {
  console.log('Testing monthlyTrend ordering and month-over-month change...')

  const summary = makeEmptySummary({
    transactions: 9,
    activeDays: 6,
    activeMonths: 3,
    byCategory: [
      { category: 'Food', currency: 'BDT', amount: 2100, transactions: 9 },
    ],
    // Intentionally unsorted input to verify chronological sorting
    byMonth: [
      { month: '2026-03', currency: 'BDT', amount: 900, transactions: 4 },
      { month: '2026-01', currency: 'BDT', amount: 600, transactions: 2 },
      { month: '2026-02', currency: 'BDT', amount: 600, transactions: 3 },
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-03-20')

  assert.deepEqual(result.monthlyTrend, [
    { key: '2026-01', amount: 600, transactions: 2 },
    { key: '2026-02', amount: 600, transactions: 3 },
    { key: '2026-03', amount: 900, transactions: 4 },
  ])
  assert.equal(result.thisMonth, 900)
  assert.equal(result.lastMonth, 600)
  assert.equal(result.currentMonthTransactions, 4)
  assert.equal(result.monthChangePercentage, 50)

  // Baseline = 0 while current > 0 -> monthChangePercentage is null
  const noBaseline = buildInsightsFromSummary(
    makeEmptySummary({
      transactions: 1,
      activeDays: 1,
      activeMonths: 1,
      byCategory: [{ category: 'Food', currency: 'BDT', amount: 400, transactions: 1 }],
      byMonth: [{ month: '2026-03', currency: 'BDT', amount: 400, transactions: 1 }],
    }),
    convertToBDT,
    '2026-03-20',
  )
  assert.equal(noBaseline.thisMonth, 400)
  assert.equal(noBaseline.lastMonth, 0)
  assert.equal(noBaseline.monthChangePercentage, null)

  console.log('✓ Monthly trend & change percentage tests passed')
}

// ---------------------------------------------------------------------------
// 4. Year/month boundary handling (Jan -> Dec & dailySpending length)
// ---------------------------------------------------------------------------

function testMonthAndYearBoundaries() {
  console.log('Testing January -> December year boundary and dailySpending length...')

  const summary = makeEmptySummary({
    transactions: 5,
    activeDays: 3,
    activeMonths: 2,
    byCategory: [
      { category: 'Food', currency: 'BDT', amount: 1500, transactions: 3 },
      { category: 'Bills', currency: 'BDT', amount: 1000, transactions: 2 },
    ],
    byMonth: [
      { month: '2025-12', currency: 'BDT', amount: 2000, transactions: 3 },
      { month: '2026-01', currency: 'BDT', amount: 500, transactions: 2 },
    ],
    byMonthCategory: [
      { month: '2025-12', category: 'Bills', currency: 'BDT', amount: 1000, transactions: 2 },
      { month: '2025-12', category: 'Food', currency: 'BDT', amount: 1000, transactions: 1 },
      { month: '2026-01', category: 'Food', currency: 'BDT', amount: 500, transactions: 2 },
    ],
    byDay: [
      { date: '2025-12-30', currency: 'BDT', amount: 2000, transactions: 3 },
      { date: '2026-01-01', currency: 'BDT', amount: 200, transactions: 1 },
      { date: '2026-01-15', currency: 'BDT', amount: 300, transactions: 1 },
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-01-15')

  assert.equal(result.thisMonth, 500)
  assert.equal(result.lastMonth, 2000, 'January referenceDate must resolve lastMonth to 2025-12')
  assert.equal(result.monthChangePercentage, -75)
  assert.equal(result.dailySpending.length, 15, 'dailySpending length must match day of month (15)')
  assert.equal(result.dailySpending[0].key, '2026-01-01')
  assert.equal(result.dailySpending[0].amount, 200)
  assert.equal(result.dailySpending[14].key, '2026-01-15')
  assert.equal(result.dailySpending[14].amount, 300)
  assert.equal(result.biggestCategoryDecrease?.category, 'Bills')
  assert.equal(result.biggestCategoryDecrease?.amount, -1000)
  assert.equal(result.biggestCategoryDecrease?.percentage, -100)

  // Early January weeklySpending crosses into late December
  const earlyJan = buildInsightsFromSummary(summary, convertToBDT, '2026-01-03')
  assert.equal(earlyJan.dailySpending.length, 3)
  assert.deepEqual(
    earlyJan.weeklySpending.map((p) => p.key),
    [
      '2025-12-28',
      '2025-12-29',
      '2025-12-30',
      '2025-12-31',
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ],
  )
  assert.equal(earlyJan.weeklySpending[2].amount, 2000)
  assert.equal(earlyJan.weeklySpending[4].amount, 200)

  console.log('✓ Month & year boundary tests passed')
}

// ---------------------------------------------------------------------------
// 5. Mixed currencies (USD + BDT + EUR) & selectLargestExpense tie-breaking
// ---------------------------------------------------------------------------

function testMixedCurrenciesAndSelectLargestExpense() {
  console.log('Testing mixed currencies (USD + BDT + EUR) and selectLargestExpense...')

  // selectLargestExpense: empty
  assert.equal(selectLargestExpense([], convertToBDT), null)

  // selectLargestExpense: 20 USD (2400 BDT) beats 1500 BDT and 10 EUR (1300 BDT)
  const winner = selectLargestExpense(
    [
      { id: 'bdt-1', title: 'Groceries', amount: 1500, currency: 'BDT', category: 'Food', date: '2026-03-19' },
      { id: 'usd-1', title: 'Cloud Hosting', amount: 20, currency: 'USD', category: 'Subscription', date: '2026-03-10' },
      { id: 'eur-1', title: 'Book', amount: 10, currency: 'EUR', category: 'Education', date: '2026-03-20' },
    ],
    convertToBDT,
  )
  assert.ok(winner)
  assert.equal(winner.id, 'usd-1')
  assert.equal(winner.title, 'Cloud Hosting')
  assert.equal(winner.amount, 2400)
  assert.equal(winner.currency, 'USD')

  // selectLargestExpense: tie on converted amount picks the latest date (regardless of array order)
  const tieOlderFirst = selectLargestExpense(
    [
      { id: 'usd-older', title: 'USD Older', amount: 10, currency: 'USD', category: 'Food', date: '2026-03-05' },
      { id: 'bdt-newer', title: 'BDT Newer', amount: 1200, currency: 'BDT', category: 'Food', date: '2026-03-18' },
    ],
    convertToBDT,
  )
  assert.equal(tieOlderFirst?.id, 'bdt-newer')
  assert.equal(tieOlderFirst?.amount, 1200)

  const tieNewerFirst = selectLargestExpense(
    [
      { id: 'bdt-newer', title: 'BDT Newer', amount: 1200, currency: 'BDT', category: 'Food', date: '2026-03-18' },
      { id: 'usd-older', title: 'USD Older', amount: 10, currency: 'USD', category: 'Food', date: '2026-03-05' },
    ],
    convertToBDT,
  )
  assert.equal(tieNewerFirst?.id, 'bdt-newer')

  // buildInsightsFromSummary collapses USD + BDT + EUR buckets across every dimension
  const summary = makeEmptySummary({
    transactions: 4,
    activeDays: 2,
    activeMonths: 1,
    byCategory: [
      { category: 'Food', currency: 'BDT', amount: 1500, transactions: 1 },
      { category: 'Food', currency: 'USD', amount: 10, transactions: 1 }, // 1200 BDT -> Food = 2700
      { category: 'Travel', currency: 'EUR', amount: 10, transactions: 1 }, // 1300 BDT
      { category: 'Subscription', currency: 'USD', amount: 20, transactions: 1 }, // 2400 BDT
    ],
    byMonth: [
      { month: '2026-03', currency: 'BDT', amount: 1500, transactions: 1 },
      { month: '2026-03', currency: 'USD', amount: 30, transactions: 2 }, // 3600 BDT
      { month: '2026-03', currency: 'EUR', amount: 10, transactions: 1 }, // 1300 BDT
    ],
    byPaymentMethod: [
      { paymentMethod: 'Card', currency: 'USD', amount: 30, transactions: 2 }, // 3600
      { paymentMethod: 'Card', currency: 'EUR', amount: 10, transactions: 1 }, // 1300 -> Card = 4900
      { paymentMethod: 'Cash', currency: 'BDT', amount: 1500, transactions: 1 }, // 1500
    ],
    byDay: [
      { date: '2026-03-10', currency: 'USD', amount: 20, transactions: 1 }, // 2400
      { date: '2026-03-15', currency: 'BDT', amount: 1500, transactions: 1 },
      { date: '2026-03-15', currency: 'USD', amount: 10, transactions: 1 },
      { date: '2026-03-15', currency: 'EUR', amount: 10, transactions: 1 }, // 4000 across 3 txns
    ],
    largestExpenses: [
      { id: 'bdt-1', title: 'Groceries', amount: 1500, currency: 'BDT', category: 'Food', date: '2026-03-15' },
      { id: 'usd-1', title: 'Cloud Hosting', amount: 20, currency: 'USD', category: 'Subscription', date: '2026-03-10' },
      { id: 'eur-1', title: 'Train Ticket', amount: 10, currency: 'EUR', category: 'Travel', date: '2026-03-15' },
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-03-15')

  assert.equal(result.total, 6400)
  assert.equal(result.thisMonth, 6400)
  assert.equal(result.currentMonthTransactions, 4)
  assert.deepEqual(
    result.categoryBreakdown.map((c) => ({ category: c.category, amount: c.amount, txns: c.transactions })),
    [
      { category: 'Food', amount: 2700, txns: 2 },
      { category: 'Subscription', amount: 2400, txns: 1 },
      { category: 'Travel', amount: 1300, txns: 1 },
    ],
  )
  assert.equal(result.paymentDistribution[0].paymentMethod, 'Card')
  assert.equal(result.paymentDistribution[0].amount, 4900)
  assert.equal(result.paymentDistribution[0].transactions, 3)
  assert.equal(result.largestExpense?.id, 'usd-1')
  assert.equal(result.largestExpense?.amount, 2400)

  console.log('✓ Mixed currencies & selectLargestExpense tests passed')
}

// ---------------------------------------------------------------------------
// 6. biggestCategoryIncrease & biggestCategoryDecrease
// ---------------------------------------------------------------------------

function testCategoryMovements() {
  console.log('Testing biggestCategoryIncrease and biggestCategoryDecrease...')

  const summary = makeEmptySummary({
    transactions: 7,
    activeDays: 5,
    activeMonths: 2,
    byCategory: [
      { category: 'Food', currency: 'BDT', amount: 3000, transactions: 3 },
      { category: 'Shopping', currency: 'BDT', amount: 2500, transactions: 2 },
      { category: 'Bills', currency: 'BDT', amount: 1800, transactions: 1 },
      { category: 'Travel', currency: 'USD', amount: 10, transactions: 1 }, // 1200 BDT
    ],
    byMonthCategory: [
      // Previous month (2026-02)
      { month: '2026-02', category: 'Food', currency: 'BDT', amount: 1000, transactions: 1 },
      { month: '2026-02', category: 'Shopping', currency: 'BDT', amount: 2000, transactions: 1 },
      { month: '2026-02', category: 'Bills', currency: 'BDT', amount: 1800, transactions: 1 },
      // Current month (2026-03)
      { month: '2026-03', category: 'Food', currency: 'BDT', amount: 2000, transactions: 2 }, // +1000 (+100%)
      { month: '2026-03', category: 'Shopping', currency: 'BDT', amount: 500, transactions: 1 }, // -1500 (-75%)
      { month: '2026-03', category: 'Travel', currency: 'USD', amount: 10, transactions: 1 }, // +1200 (prev 0 -> null%)
      // Bills in 2026-03 = 0 -> -1800 (-100%), bigger decrease than Shopping (-1500)
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-03-15')

  assert.deepEqual(result.biggestCategoryIncrease, {
    category: 'Travel',
    amount: 1200,
    percentage: null,
  })
  assert.deepEqual(result.biggestCategoryDecrease, {
    category: 'Bills',
    amount: -1800,
    percentage: -100,
  })

  console.log('✓ Category movement tests passed')
}

// ---------------------------------------------------------------------------
// 7. weeklySpending 7-day window & mostActiveDay / mostExpensiveDay
// ---------------------------------------------------------------------------

function testWeeklyWindowAndDayRecords() {
  console.log('Testing weeklySpending 7-day window, mostActiveDay, and mostExpensiveDay...')

  const summary = makeEmptySummary({
    transactions: 10,
    activeDays: 4,
    activeMonths: 1,
    byCategory: [
      { category: 'Food', currency: 'BDT', amount: 6400, transactions: 10 },
    ],
    byDay: [
      // Outside the 7-day window ending 2026-03-20 (window is 2026-03-14..2026-03-20)
      { date: '2026-03-10', currency: 'BDT', amount: 3000, transactions: 1 },
      // Inside window: 3 txns, 500 BDT
      { date: '2026-03-15', currency: 'BDT', amount: 500, transactions: 3 },
      // Inside window: 3 txns, 900 BDT -> ties 2026-03-15 on transactions, wins on higher amount
      { date: '2026-03-18', currency: 'BDT', amount: 900, transactions: 3 },
      // Inside window: 2 txns, 2000 BDT (split across USD + BDT: 10 USD = 1200 + 800 = 2000)
      { date: '2026-03-20', currency: 'USD', amount: 10, transactions: 1 },
      { date: '2026-03-20', currency: 'BDT', amount: 800, transactions: 2 },
    ],
  })

  const result = buildInsightsFromSummary(summary, convertToBDT, '2026-03-20')

  assert.equal(result.weeklySpending.length, 7)
  assert.deepEqual(
    result.weeklySpending.map((p) => ({ key: p.key, amount: p.amount, transactions: p.transactions })),
    [
      { key: '2026-03-14', amount: 0, transactions: 0 },
      { key: '2026-03-15', amount: 500, transactions: 3 },
      { key: '2026-03-16', amount: 0, transactions: 0 },
      { key: '2026-03-17', amount: 0, transactions: 0 },
      { key: '2026-03-18', amount: 900, transactions: 3 },
      { key: '2026-03-19', amount: 0, transactions: 0 },
      { key: '2026-03-20', amount: 2000, transactions: 3 },
    ],
  )

  // 2026-03-15, 2026-03-18, and 2026-03-20 all have 3 transactions; 2026-03-20 has highest amount (2000)
  assert.deepEqual(result.mostActiveDay, {
    date: '2026-03-20',
    amount: 2000,
    transactions: 3,
  })
  // 2026-03-10 has the highest amount (3000) overall
  assert.deepEqual(result.mostExpensiveDay, {
    date: '2026-03-10',
    amount: 3000,
    transactions: 1,
  })

  console.log('✓ Weekly window & day record tests passed')
}

// ---------------------------------------------------------------------------
// 8. Shared helpers: summarizeCategorySpending & monthDateRange
// ---------------------------------------------------------------------------

function testSharedSummaryHelpers() {
  console.log('Testing summarizeCategorySpending and monthDateRange...')

  assert.deepEqual(summarizeCategorySpending(null, convertToBDT), { byCategory: {}, total: 0 })
  assert.deepEqual(summarizeCategorySpending(undefined, convertToBDT), { byCategory: {}, total: 0 })
  assert.deepEqual(summarizeCategorySpending(makeEmptySummary(), convertToBDT), { byCategory: {}, total: 0 })

  const collapsed = summarizeCategorySpending(
    {
      byCategory: [
        { category: 'Food', currency: 'BDT', amount: 600, transactions: 2 },
        { category: 'Food', currency: 'USD', amount: 5, transactions: 1 }, // 600 BDT -> Food = 1200
        { category: 'Bills', currency: 'EUR', amount: 10, transactions: 1 }, // 1300 BDT
      ],
    },
    convertToBDT,
  )
  assert.deepEqual(collapsed.byCategory, {
    Food: 1200,
    Bills: 1300,
  })
  assert.equal(collapsed.total, 2500)

  assert.deepEqual(monthDateRange('2026-04-15'), { start: '2026-04-01', end: '2026-04-30' })
  assert.deepEqual(monthDateRange('2026-02-10'), { start: '2026-02-01', end: '2026-02-28' })
  assert.deepEqual(monthDateRange('2024-02-10'), { start: '2024-02-01', end: '2024-02-29' })
  assert.deepEqual(monthDateRange('2026-01-01'), { start: '2026-01-01', end: '2026-01-31' })
  assert.deepEqual(monthDateRange('2025-12-31'), { start: '2025-12-01', end: '2025-12-31' })

  console.log('✓ Shared summary helper tests passed')
}

// ---------------------------------------------------------------------------
// Run Test Suite
// ---------------------------------------------------------------------------

testEmptySummary()
testCategoriesSortingAndPercentages()
testMonthlyTrendAndMonthChange()
testMonthAndYearBoundaries()
testMixedCurrenciesAndSelectLargestExpense()
testCategoryMovements()
testWeeklyWindowAndDayRecords()
testSharedSummaryHelpers()

console.log('\n========================================')
console.log('All 8 analytics summary test suites passed!')
console.log('========================================\n')
