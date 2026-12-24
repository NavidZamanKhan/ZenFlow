import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isValidExchangeRate, tryConvertAmount } from './currency.ts'
import { currentYearMonth, deriveNotifications } from './notifications.ts'
import {
  convertBudgetAmountForStorage,
  getDisplayBudgetValues,
  hasStoredBudgetValues,
  resolveBudgetStorageCurrency,
  resolveCategoryBudgetUpdate,
  resolveMonthlyTotalUpdate,
} from './budget-currency.ts'

// ---------------------------------------------------------------------------
// Regression Tests for Cross-Currency Budget Storage & Partial Updates
// ---------------------------------------------------------------------------

const RATES = {
  USD: 1.0,
  BDT: 120.0,
  EUR: 0.9,
  GBP: 0.8,
  INR: 84.0,
  JPY: 150.0,
  CAD: 1.35,
  AUD: 1.5,
}

function makeEmptyBudget(currency = 'BDT') {
  return {
    monthlyTotal: 0,
    currency,
    categoryBudgets: {
      Food: 0,
      Transportation: 0,
      Bills: 0,
      Shopping: 0,
      Entertainment: 0,
      Education: 0,
      Healthcare: 0,
      Travel: 0,
      Subscription: 0,
      Others: 0,
    },
    warningThresholds: [50, 75, 90, 100],
    alertedThresholds: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

function makeExistingBdtBudget() {
  return {
    ...makeEmptyBudget('BDT'),
    monthlyTotal: 12000,
    categoryBudgets: {
      ...makeEmptyBudget('BDT').categoryBudgets,
      Food: 6000,
      Bills: 3000,
      Transportation: 1500,
    },
    warningThresholds: [40, 75, 95],
  }
}

/**
 * Simulates the Django BudgetDetailView PUT (partial=True) + GET reload round-trip.
 */
function simulateBackendPartialPut(current, patch) {
  const persisted = JSON.parse(JSON.stringify(current))
  if (patch.monthlyTotal !== undefined) persisted.monthlyTotal = patch.monthlyTotal
  if (patch.currency !== undefined) persisted.currency = patch.currency
  if (patch.categoryBudgets !== undefined) {
    persisted.categoryBudgets = { ...patch.categoryBudgets }
  }
  if (patch.warningThresholds !== undefined) {
    persisted.warningThresholds = [...patch.warningThresholds]
  }
  return JSON.parse(JSON.stringify(persisted))
}

function testSameCurrencyPartialUpdatesHaveZeroConversionOrRounding() {
  console.log('Testing same-currency partial updates (zero conversion/rounding)...')

  const original = makeExistingBdtBudget()

  // Same-currency monthlyTotal update (even with fractional amount & missing rates)
  const monthlyRes = resolveMonthlyTotalUpdate({
    budget: original,
    amount: 15432.75,
    inputCurrency: 'BDT',
    rates: {},
    now: '2026-02-01T00:00:00.000Z',
  })

  assert.equal(monthlyRes.ok, true)
  assert.equal(monthlyRes.converted, false)
  assert.equal(monthlyRes.storageCurrency, 'BDT')
  assert.equal(monthlyRes.storedAmount, 15432.75)
  assert.deepEqual(monthlyRes.patch, {
    monthlyTotal: 15432.75,
    currency: 'BDT',
  })
  assert.equal(monthlyRes.optimisticBudget.categoryBudgets.Food, 6000)
  assert.equal(monthlyRes.optimisticBudget.categoryBudgets.Bills, 3000)
  assert.deepEqual(monthlyRes.optimisticBudget.warningThresholds, [40, 75, 95])

  // Same-currency categoryBudget update
  const catRes = resolveCategoryBudgetUpdate({
    budget: original,
    category: 'Food',
    amount: 6250.33,
    inputCurrency: 'BDT',
    rates: null,
    now: '2026-02-01T00:00:00.000Z',
  })

  assert.equal(catRes.ok, true)
  assert.equal(catRes.converted, false)
  assert.equal(catRes.storageCurrency, 'BDT')
  assert.equal(catRes.storedAmount, 6250.33)
  assert.equal(catRes.patch.currency, 'BDT')
  assert.equal(catRes.patch.categoryBudgets.Food, 6250.33)
  assert.equal(catRes.patch.categoryBudgets.Bills, 3000)
  assert.equal(catRes.patch.categoryBudgets.Transportation, 1500)
  assert.equal(catRes.patch.monthlyTotal, undefined, 'monthlyTotal should not be overwritten by category patch')
  assert.equal(catRes.optimisticBudget.monthlyTotal, 12000)
  assert.deepEqual(catRes.optimisticBudget.warningThresholds, [40, 75, 95])

  console.log('✓ Same-currency partial update tests passed')
}

function testEmptyBudgetInitializationInNonDefaultCurrency() {
  console.log('Testing brand-new empty budget initialization in non-default currency...')

  const empty = makeEmptyBudget('BDT')
  assert.equal(hasStoredBudgetValues(empty), false)
  assert.equal(resolveBudgetStorageCurrency(empty, 'USD'), 'USD')

  // Initializing monthlyTotal on empty budget while viewing in USD
  const monthlyInit = resolveMonthlyTotalUpdate({
    budget: empty,
    amount: 2500,
    inputCurrency: 'USD',
    rates: null, // Should succeed with zero conversion even without rates
  })

  assert.equal(monthlyInit.ok, true)
  assert.equal(monthlyInit.converted, false)
  assert.equal(monthlyInit.storageCurrency, 'USD')
  assert.equal(monthlyInit.storedAmount, 2500)
  assert.deepEqual(monthlyInit.patch, {
    monthlyTotal: 2500,
    currency: 'USD',
  })
  assert.equal(monthlyInit.optimisticBudget.currency, 'USD')
  assert.equal(monthlyInit.optimisticBudget.monthlyTotal, 2500)
  assert.equal(hasStoredBudgetValues(monthlyInit.optimisticBudget), true)

  // Initializing via a single category on an empty budget while viewing in EUR
  const catInit = resolveCategoryBudgetUpdate({
    budget: empty,
    category: 'Bills',
    amount: 420.5,
    inputCurrency: 'EUR',
    rates: {},
  })

  assert.equal(catInit.ok, true)
  assert.equal(catInit.converted, false)
  assert.equal(catInit.storageCurrency, 'EUR')
  assert.equal(catInit.storedAmount, 420.5)
  assert.equal(catInit.patch.currency, 'EUR')
  assert.equal(catInit.patch.categoryBudgets.Bills, 420.5)
  assert.equal(catInit.optimisticBudget.currency, 'EUR')
  assert.equal(catInit.optimisticBudget.monthlyTotal, 0)

  console.log('✓ Empty budget initialization tests passed')
}

function testPartialMonthlyTotalUpdateAfterSwitchingDisplayCurrency() {
  console.log('Testing partial monthlyTotal update after switching display currency...')

  const original = makeExistingBdtBudget()
  // Stored: BDT, monthlyTotal=12000, Food=6000, Bills=3000, Transportation=1500
  // User switches display to USD and updates ONLY monthlyTotal to $150 (150 * 120 = 18000 BDT)
  const res = resolveMonthlyTotalUpdate({
    budget: original,
    amount: 150,
    inputCurrency: 'USD',
    rates: RATES,
  })

  assert.equal(res.ok, true)
  assert.equal(res.converted, true)
  assert.equal(res.storageCurrency, 'BDT', 'Stored currency must remain BDT')
  assert.equal(res.storedAmount, 18000)
  assert.deepEqual(res.patch, {
    monthlyTotal: 18000,
    currency: 'BDT',
  })

  const afterPut = simulateBackendPartialPut(original, res.patch)
  assert.equal(afterPut.currency, 'BDT')
  assert.equal(afterPut.monthlyTotal, 18000)
  assert.equal(afterPut.categoryBudgets.Food, 6000, 'Untouched Food budget must stay exact 6000 BDT')
  assert.equal(afterPut.categoryBudgets.Bills, 3000, 'Untouched Bills budget must stay exact 3000 BDT')
  assert.equal(afterPut.categoryBudgets.Transportation, 1500, 'Untouched Transportation must stay exact 1500 BDT')
  assert.deepEqual(afterPut.warningThresholds, [40, 75, 95], 'warningThresholds must be preserved')

  // Verify original object was not mutated
  assert.equal(original.monthlyTotal, 12000)
  assert.equal(original.currency, 'BDT')

  console.log('✓ Partial monthlyTotal cross-currency update tests passed')
}

function testPartialCategoryBudgetUpdatesAcrossMultipleCategoriesAndCurrencies() {
  console.log('Testing partial categoryBudget updates across multiple categories after switching currency...')

  const original = makeExistingBdtBudget()
  // Step 1: Switch display to USD, edit ONLY Food to $75 -> 75 * 120 = 9000 BDT
  const foodEdit = resolveCategoryBudgetUpdate({
    budget: original,
    category: 'Food',
    amount: 75,
    inputCurrency: 'USD',
    rates: RATES,
  })

  assert.equal(foodEdit.ok, true)
  assert.equal(foodEdit.converted, true)
  assert.equal(foodEdit.storageCurrency, 'BDT')
  assert.equal(foodEdit.storedAmount, 9000)
  assert.equal(foodEdit.patch.currency, 'BDT')
  assert.equal(foodEdit.patch.monthlyTotal, undefined)

  const afterFoodPut = simulateBackendPartialPut(original, foodEdit.patch)
  assert.equal(afterFoodPut.currency, 'BDT')
  assert.equal(afterFoodPut.monthlyTotal, 12000, 'Untouched monthlyTotal must stay exact 12000 BDT')
  assert.equal(afterFoodPut.categoryBudgets.Food, 9000)
  assert.equal(afterFoodPut.categoryBudgets.Bills, 3000, 'Untouched Bills must stay exact 3000 BDT')
  assert.equal(afterFoodPut.categoryBudgets.Transportation, 1500, 'Untouched Transportation must stay exact 1500 BDT')
  assert.deepEqual(afterFoodPut.warningThresholds, [40, 75, 95])

  // Step 2: Switch display to EUR, edit ONLY Shopping to €45 -> (45 / 0.9) * 120 = 6000 BDT
  const shoppingEdit = resolveCategoryBudgetUpdate({
    budget: afterFoodPut,
    category: 'Shopping',
    amount: 45,
    inputCurrency: 'EUR',
    rates: RATES,
  })

  assert.equal(shoppingEdit.ok, true)
  assert.equal(shoppingEdit.converted, true)
  assert.equal(shoppingEdit.storageCurrency, 'BDT')
  assert.equal(shoppingEdit.storedAmount, 6000)

  const afterShoppingPut = simulateBackendPartialPut(afterFoodPut, shoppingEdit.patch)
  assert.equal(afterShoppingPut.currency, 'BDT')
  assert.equal(afterShoppingPut.monthlyTotal, 12000)
  assert.equal(afterShoppingPut.categoryBudgets.Food, 9000, 'Previously updated Food must stay exact 9000 BDT')
  assert.equal(afterShoppingPut.categoryBudgets.Bills, 3000, 'Untouched Bills must stay exact 3000 BDT')
  assert.equal(afterShoppingPut.categoryBudgets.Transportation, 1500)
  assert.equal(afterShoppingPut.categoryBudgets.Shopping, 6000)
  assert.deepEqual(afterShoppingPut.warningThresholds, [40, 75, 95])

  // Step 3: Non-terminating decimal conversion rounds cleanly to 2 decimal places (backend DecimalField constraint)
  // €100 -> (100 / 0.9) * 120 = 13333.3333... -> 13333.33
  const fractionalEdit = resolveCategoryBudgetUpdate({
    budget: afterShoppingPut,
    category: 'Education',
    amount: 100,
    inputCurrency: 'EUR',
    rates: RATES,
  })
  assert.equal(fractionalEdit.ok, true)
  assert.equal(fractionalEdit.storedAmount, 13333.33)
  assert.equal(
    Number(fractionalEdit.storedAmount.toFixed(2)),
    fractionalEdit.storedAmount,
    'Converted amount must have at most 2 decimal places for backend serializer',
  )

  console.log('✓ Multi-category cross-currency partial update tests passed')
}

function testReloadRefreshDisplayConsistencyAcrossCurrencies() {
  console.log('Testing reload/refresh consistency across display currencies...')

  const initial = makeExistingBdtBudget()
  // User switches to USD, updates Food to $75 (9000 BDT), then updates monthlyTotal to $200 (24000 BDT)
  const step1 = resolveCategoryBudgetUpdate({
    budget: initial,
    category: 'Food',
    amount: 75,
    inputCurrency: 'USD',
    rates: RATES,
  })
  assert.equal(step1.ok, true)
  const persisted1 = simulateBackendPartialPut(initial, step1.patch)

  const step2 = resolveMonthlyTotalUpdate({
    budget: persisted1,
    amount: 200,
    inputCurrency: 'USD',
    rates: RATES,
  })
  assert.equal(step2.ok, true)
  const reloadedFromBackend = simulateBackendPartialPut(persisted1, step2.patch)

  // View reloaded budget in BDT (stored currency)
  const viewBdt = getDisplayBudgetValues(reloadedFromBackend, 'BDT', RATES)
  assert.equal(viewBdt.conversionAvailable, true)
  assert.equal(viewBdt.monthlyTotal, 24000)
  assert.equal(viewBdt.categoryBudgets.Food, 9000)
  assert.equal(viewBdt.categoryBudgets.Bills, 3000)
  assert.equal(viewBdt.categoryBudgets.Transportation, 1500)

  // View reloaded budget in USD
  const viewUsd = getDisplayBudgetValues(reloadedFromBackend, 'USD', RATES)
  assert.equal(viewUsd.conversionAvailable, true)
  assert.equal(viewUsd.monthlyTotal, 200)
  assert.equal(viewUsd.categoryBudgets.Food, 75)
  assert.equal(viewUsd.categoryBudgets.Bills, 25)
  assert.equal(viewUsd.categoryBudgets.Transportation, 12.5)

  // View reloaded budget in EUR (rates: EUR=0.9, BDT=120 => factor 0.9/120 = 0.0075)
  const viewEur = getDisplayBudgetValues(reloadedFromBackend, 'EUR', RATES)
  assert.equal(viewEur.conversionAvailable, true)
  assert.equal(viewEur.monthlyTotal, 180)
  assert.equal(viewEur.categoryBudgets.Food, 67.5)
  assert.equal(viewEur.categoryBudgets.Bills, 22.5)
  assert.equal(viewEur.categoryBudgets.Transportation, 11.25)

  // Re-view in BDT again -> exact original stored numbers, zero drift
  const viewBdtAgain = getDisplayBudgetValues(reloadedFromBackend, 'BDT', RATES)
  assert.equal(viewBdtAgain.monthlyTotal, 24000)
  assert.equal(viewBdtAgain.categoryBudgets.Food, 9000)
  assert.equal(viewBdtAgain.categoryBudgets.Bills, 3000)
  assert.deepEqual(reloadedFromBackend.warningThresholds, [40, 75, 95])

  console.log('✓ Reload/refresh display consistency tests passed')
}

function testUnavailableAndInvalidExchangeRatesFailSafely() {
  console.log('Testing unavailable, zero, negative, NaN, and Infinity exchange rates...')

  assert.equal(isValidExchangeRate(120), true)
  assert.equal(isValidExchangeRate(0.001), true)
  assert.equal(isValidExchangeRate(0), false)
  assert.equal(isValidExchangeRate(-120), false)
  assert.equal(isValidExchangeRate(Number.NaN), false)
  assert.equal(isValidExchangeRate(Number.POSITIVE_INFINITY), false)
  assert.equal(isValidExchangeRate(Number.NEGATIVE_INFINITY), false)
  assert.equal(isValidExchangeRate(undefined), false)
  assert.equal(isValidExchangeRate(null), false)
  assert.equal(isValidExchangeRate('120'), false)

  const original = makeExistingBdtBudget()
  const snapshot = JSON.stringify(original)

  const badRateSets = [
    null,
    undefined,
    {},
    { USD: 1 }, // missing target BDT
    { BDT: 120 }, // missing source USD
    { USD: 0, BDT: 120 },
    { USD: 1, BDT: 0 },
    { USD: -1, BDT: 120 },
    { USD: 1, BDT: -120 },
    { USD: Number.NaN, BDT: 120 },
    { USD: 1, BDT: Number.NaN },
    { USD: Number.POSITIVE_INFINITY, BDT: 120 },
    { USD: 1, BDT: Number.POSITIVE_INFINITY },
  ]

  for (const badRates of badRateSets) {
    assert.equal(
      tryConvertAmount(50, 'BDT', badRates, 'USD'),
      null,
      `tryConvertAmount must return null for bad rates: ${JSON.stringify(badRates)}`,
    )

    const monthlyFail = resolveMonthlyTotalUpdate({
      budget: original,
      amount: 100,
      inputCurrency: 'USD',
      rates: badRates,
    })
    assert.equal(monthlyFail.ok, false)
    assert.equal(monthlyFail.reason, 'unavailable_exchange_rate')

    const categoryFail = resolveCategoryBudgetUpdate({
      budget: original,
      category: 'Food',
      amount: 50,
      inputCurrency: 'USD',
      rates: badRates,
    })
    assert.equal(categoryFail.ok, false)
    assert.equal(categoryFail.reason, 'unavailable_exchange_rate')

    // Even setting to 0 across currencies with broken rates must fail safely
    const zeroCrossCurrencyFail = convertBudgetAmountForStorage(0, 'USD', 'BDT', badRates)
    assert.equal(zeroCrossCurrencyFail.ok, false)
    assert.equal(zeroCrossCurrencyFail.reason, 'unavailable_exchange_rate')

    // Display helper must report conversionAvailable: false and never silently substitute rate = 1
    const displayFail = getDisplayBudgetValues(original, 'USD', badRates)
    assert.equal(displayFail.conversionAvailable, false)
    assert.equal(displayFail.monthlyTotal, 0)
    assert.equal(displayFail.categoryBudgets.Food, 0)
  }

  // Invalid numeric amounts must also be rejected cleanly
  for (const badAmount of [-1, -0.01, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const monthlyInvalid = resolveMonthlyTotalUpdate({
      budget: original,
      amount: badAmount,
      inputCurrency: 'BDT',
      rates: RATES,
    })
    assert.equal(monthlyInvalid.ok, false)
    assert.equal(monthlyInvalid.reason, 'invalid_amount')

    const categoryInvalid = resolveCategoryBudgetUpdate({
      budget: original,
      category: 'Food',
      amount: badAmount,
      inputCurrency: 'BDT',
      rates: RATES,
    })
    assert.equal(categoryInvalid.ok, false)
    assert.equal(categoryInvalid.reason, 'invalid_amount')
  }

  // Original budget must be completely untouched after all failed attempts
  assert.equal(JSON.stringify(original), snapshot)

  console.log('✓ Unavailable/invalid exchange rate and invalid amount tests passed')
}

async function testPersistenceFlowErrorHandlingAndNoCorruptPut() {
  console.log('Testing persistence flow: no PUT on conversion error & rollback on API failure...')

  let state = makeExistingBdtBudget()
  let apiCalls = 0

  async function saveCategory(category, amount, inputCurrency, rates, apiImpl) {
    const original = state
    const resolved = resolveCategoryBudgetUpdate({
      budget: original,
      category,
      amount,
      inputCurrency,
      rates,
    })
    if (!resolved.ok) {
      return false
    }
    state = resolved.optimisticBudget
    try {
      apiCalls += 1
      const updated = await apiImpl(resolved.patch)
      state = updated
      return true
    } catch {
      state = original
      return false
    }
  }

  // 1. Unavailable rate: must return false, make 0 API calls, leave state untouched
  const okBadRate = await saveCategory('Food', 50, 'USD', { USD: 1, BDT: Number.NaN }, async (patch) =>
    simulateBackendPartialPut(state, patch),
  )
  assert.equal(okBadRate, false)
  assert.equal(apiCalls, 0, 'Must NOT send PUT request when exchange rate is unavailable')
  assert.equal(state.currency, 'BDT')
  assert.equal(state.categoryBudgets.Food, 6000)

  // 2. API rejection: must return false and roll back optimistic update
  const okApiFailure = await saveCategory('Food', 75, 'USD', RATES, async () => {
    throw new Error('500 Internal Server Error')
  })
  assert.equal(okApiFailure, false)
  assert.equal(apiCalls, 1)
  assert.equal(state.currency, 'BDT')
  assert.equal(state.categoryBudgets.Food, 6000, 'State must roll back on API error')

  // 3. Valid cross-currency update with healthy API: returns true and persists converted value
  const okSuccess = await saveCategory('Food', 75, 'USD', RATES, async (patch) =>
    simulateBackendPartialPut(makeExistingBdtBudget(), patch),
  )
  assert.equal(okSuccess, true)
  assert.equal(apiCalls, 2)
  assert.equal(state.currency, 'BDT')
  assert.equal(state.categoryBudgets.Food, 9000)
  assert.equal(state.categoryBudgets.Bills, 3000)
  assert.equal(state.monthlyTotal, 12000)

  console.log('✓ Persistence flow and error handling tests passed')
}

async function testDisplayCurrencySwitchingNeverRewritesBudget() {
  console.log('Testing display currency switching does not rewrite stored budget or drift...')

  // 1. Verify SettingsProvider has no mount-time or updateSection budget PUT/conversion hooks
  const settingsSource = readFileSync(new URL('../hooks/use-settings.tsx', import.meta.url), 'utf8')
  for (const forbidden of ['apiUpdateBudget', 'apiGetBudget', 'convertAmount', 'fetchExchangeRates']) {
    assert.equal(
      settingsSource.includes(forbidden),
      false,
      `use-settings.tsx must not reference ${forbidden} (display currency changes must never rewrite stored budgets)`,
    )
  }

  // 2. Repeated display-currency switches leave stored budget strictly immutable with zero drift
  const stored = makeExistingBdtBudget()
  const storedSnapshot = JSON.stringify(stored)
  const sequence = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'USD', 'BDT']

  for (const displayCurrency of sequence) {
    const view = getDisplayBudgetValues(stored, displayCurrency, RATES)
    assert.equal(view.conversionAvailable, true)
    assert.equal(JSON.stringify(stored), storedSnapshot, `Switching to ${displayCurrency} must not mutate stored budget`)
    if (displayCurrency === 'USD') {
      assert.equal(view.monthlyTotal, 100)
      assert.equal(view.categoryBudgets.Food, 50)
      assert.equal(view.categoryBudgets.Bills, 25)
    } else if (displayCurrency === 'BDT') {
      assert.equal(view.monthlyTotal, 12000)
      assert.equal(view.categoryBudgets.Food, 6000)
      assert.equal(view.categoryBudgets.Bills, 3000)
      assert.equal(view.categoryBudgets.Transportation, 1500)
    }
  }

  // 3. Notification threshold evaluation stays consistent across display currencies
  const month = currentYearMonth()
  const dateInMonth = `${month}-10`
  const expenses = [
    { id: 'e1', title: 'Dinner', amount: 25, currency: 'USD', category: 'Food', date: dateInMonth }, // 3000 BDT
    { id: 'e2', title: 'Groceries', amount: 1800, currency: 'BDT', category: 'Food', date: dateInMonth }, // 1800 BDT -> 4800/6000 = 80%
  ]

  for (const displayCurrency of ['BDT', 'USD', 'EUR']) {
    const notifs = deriveNotifications({
      tasks: [],
      events: [],
      expenses,
      budget: stored,
      readIds: new Set(),
      currency: displayCurrency,
      convert: (amount, fromCurrency = 'BDT') =>
        tryConvertAmount(amount, displayCurrency, RATES, fromCurrency) ?? amount,
    })
    const foodAlert = notifs.find((n) => n.id.startsWith('notif-budget-cat-') && n.id.includes('-Food-'))
    assert.ok(foodAlert, `Expected Food alert when viewing in ${displayCurrency}`)
    assert.equal(
      foodAlert.id,
      `notif-budget-cat-75-Food-${month}`,
      `Food threshold must remain 75% (80% spent) when viewing in ${displayCurrency}`,
    )
    const monthlyAlert = notifs.find((n) => n.id.startsWith('notif-budget-total-'))
    assert.ok(monthlyAlert, `Expected monthly total alert (4800/12000 = 40%) when viewing in ${displayCurrency}`)
    assert.equal(monthlyAlert.id, `notif-budget-total-40-${month}`)
  }

  console.log('✓ Display currency switching & threshold consistency tests passed')
}

// ---------------------------------------------------------------------------
// Run Test Suite
// ---------------------------------------------------------------------------
testSameCurrencyPartialUpdatesHaveZeroConversionOrRounding()
testEmptyBudgetInitializationInNonDefaultCurrency()
testPartialMonthlyTotalUpdateAfterSwitchingDisplayCurrency()
testPartialCategoryBudgetUpdatesAcrossMultipleCategoriesAndCurrencies()
testReloadRefreshDisplayConsistencyAcrossCurrencies()
testUnavailableAndInvalidExchangeRatesFailSafely()
await testPersistenceFlowErrorHandlingAndNoCorruptPut()
await testDisplayCurrencySwitchingNeverRewritesBudget()

console.log('\n========================================')
console.log('All 8 budget cross-currency test suites passed!')
console.log('========================================\n')
