import assert from 'node:assert/strict'

const { crossedThreshold, currentYearMonth, deriveNotifications } = await import('./notifications.ts')
const { convertAmount, FALLBACK_RATES_USD_BASE } = await import('./currency.ts')
const {
  LEGACY_NOTIFICATION_READ_STORAGE_KEY,
  NOTIFICATION_READ_STORAGE_PREFIX,
  clearLegacyNotificationReadStorage,
  createNotificationReadStateStore,
  getNotificationReadStorageKey,
  loadNotificationReadIds,
  markNotificationIdsRead,
  saveNotificationReadIds,
} = await import('./notification-read-state.ts')

const month = currentYearMonth()
const dateInMonth = `${month}-10`

const rates = {
  ...FALLBACK_RATES_USD_BASE,
  USD: 1,
  BDT: 120,
  EUR: 0.9,
}

const makeConvert = (toCurrency) => (amount, fromCurrency = 'USD') =>
  convertAmount(amount, toCurrency, rates, fromCurrency)

const baseBudget = {
  monthlyTotal: 1000,
  currency: 'BDT',
  categoryBudgets: {
    Food: 500,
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
  warningThresholds: [40, 65, 95],
  alertedThresholds: {},
}

// 1. Custom thresholds helper
console.log('Testing crossedThreshold with custom thresholds...')
assert.equal(crossedThreshold(39.9, [40, 65, 95]), null, 'Below lowest threshold returns null')
assert.equal(crossedThreshold(40, [40, 65, 95]), 40, 'Exact match returns lowest crossed threshold')
assert.equal(crossedThreshold(72, [40, 65, 95]), 65, 'Returns highest crossed threshold')
assert.equal(crossedThreshold(105, [40, 65, 95]), 95, 'Respects configured max threshold without hardcoded 100')
assert.equal(crossedThreshold(85, [90, 100]), null, 'Does not trigger old hardcoded 80% threshold')
console.log('✓ Custom threshold tests passed')

// 2. Spending below threshold produces no budget alerts
console.log('Testing spending below threshold...')
{
  const notifs = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: '1', title: 'Snack', amount: 150, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: baseBudget,
    readIds: new Set(),
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })
  const budgetNotifs = notifs.filter((n) => n.type === 'budget')
  assert.equal(budgetNotifs.length, 0, '30% of Food and 15% of total should not trigger 40% threshold')
}
console.log('✓ Below-threshold tests passed')

// 3. Spending crossing custom threshold emits exact configured threshold
console.log('Testing spending crossing custom threshold...')
{
  const notifs = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: '1', title: 'Groceries', amount: 350, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: baseBudget,
    readIds: new Set(),
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })
  const foodAlert = notifs.find((n) => n.id === `notif-budget-cat-65-Food-${month}`)
  assert.ok(foodAlert, '70% Food spending should trigger configured 65% threshold')
  assert.equal(foodAlert.title, 'Budget alert: Food at 65%')
  assert.equal(notifs.filter((n) => n.type === 'budget').length, 1, 'Total 35% < 40% should not alert')
}
console.log('✓ Crossing-threshold tests passed')

// 4. Mixed-currency expenses & converted budget limits
console.log('Testing mixed-currency expenses and converted budget limits...')
{
  // Budget in USD: $100 Food (= 12,000 BDT at 1 USD = 120 BDT), $200 Monthly (= 24,000 BDT)
  // Expenses: $50 USD (= 6,000 BDT) + 2,400 BDT = 8,400 BDT total in Food (70% of 12,000 BDT)
  const usdBudget = {
    ...baseBudget,
    monthlyTotal: 200,
    currency: 'USD',
    categoryBudgets: { ...baseBudget.categoryBudgets, Food: 100 },
    warningThresholds: [50, 70, 100],
  }
  const notifs = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: 'e1', title: 'US Dinner', amount: 50, currency: 'USD', category: 'Food', date: dateInMonth },
      { id: 'e2', title: 'Local Lunch', amount: 2400, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: usdBudget,
    readIds: new Set(),
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })

  const foodAlert = notifs.find((n) => n.id === `notif-budget-cat-70-Food-${month}`)
  assert.ok(foodAlert, '8400 / 12000 BDT = 70% should trigger 70% Food alert (not raw 2450/100=2450%!)')
  assert.equal(foodAlert.title, 'Budget alert: Food at 70%')
  // Monthly total: 8400 / 24000 = 35% < 50% -> no monthly alert!
  const totalAlert = notifs.find((n) => n.id.startsWith('notif-budget-total-'))
  assert.equal(totalAlert, undefined, 'Converted monthly total is 35% (< 50%), must not fire false exceeded alert')
}
console.log('✓ Mixed-currency and converted budget tests passed')

// 5. Duplicate/read alert suppression & single highest alert per category
console.log('Testing duplicate/read alert suppression...')
{
  const alertId = `notif-budget-cat-95-Food-${month}`
  const notifs = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: 'e1', title: 'Feast', amount: 490, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: baseBudget,
    readIds: new Set([alertId]),
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })
  const foodAlerts = notifs.filter((n) => n.id.startsWith('notif-budget-cat-'))
  assert.equal(foodAlerts.length, 1, 'Only highest crossed threshold emitted per category (no duplicate 40/65/95 stack)')
  assert.equal(foodAlerts[0].id, alertId)
  assert.equal(foodAlerts[0].read, true, 'Previously read notification ID stays marked read')
}
console.log('✓ Duplicate/read alert suppression tests passed')

// 6. Exchange-rate fallback safety
console.log('Testing fallback exchange rate handling...')
{
  const sameCurrency = convertAmount(250, 'BDT', FALLBACK_RATES_USD_BASE, 'BDT')
  assert.equal(sameCurrency, 250, 'Same-currency conversion returns exact amount')
  const usdToBdt = convertAmount(10, 'BDT', FALLBACK_RATES_USD_BASE, 'USD')
  assert.ok(usdToBdt > 0 && Number.isFinite(usdToBdt), 'Fallback rates produce finite converted values')
}
console.log('✓ Exchange-rate fallback tests passed')

// 7. User-scoped notification read-state isolation & persistence
console.log('Testing user-scoped notification read-state persistence and isolation...')
{
  function createMockStorage(initial = {}) {
    const map = new Map(Object.entries(initial))
    return {
      map,
      getItem(key) {
        return map.has(key) ? map.get(key) : null
      },
      setItem(key, value) {
        map.set(key, String(value))
      },
      removeItem(key) {
        map.delete(key)
      },
    }
  }

  const userA = '11111111-1111-4111-8111-111111111111'
  const userB = '22222222-2222-4222-8222-222222222222'
  const foodAlertId = `notif-budget-cat-95-Food-${month}`
  const taskAlertId = 'notif-task-overdue-shared-id'

  // Seed a legacy unscoped key to verify it is NEVER inherited by any user.
  const storage = createMockStorage({
    [LEGACY_NOTIFICATION_READ_STORAGE_KEY]: JSON.stringify([foodAlertId, 'notif-legacy-only']),
  })

  // Key format uses opaque user ID, never an unscoped key
  assert.equal(
    getNotificationReadStorageKey(userA),
    `${NOTIFICATION_READ_STORAGE_PREFIX}${userA}`,
    'Storage key is scoped to opaque user ID',
  )
  assert.equal(getNotificationReadStorageKey(null), null, 'Null user produces no storage key')
  assert.equal(getNotificationReadStorageKey('   '), null, 'Blank user ID produces no storage key')

  // 7a. User A marks notifications read -> persisted for User A across refresh
  const storeBeforeRefresh = createNotificationReadStateStore({ storage })
  assert.equal(
    storeBeforeRefresh.getSnapshot(userA).size,
    0,
    'User A starts unread and does not inherit legacy unscoped key',
  )

  const readAfterMarkA = storeBeforeRefresh.markRead(userA, [foodAlertId])
  assert.ok(readAfterMarkA.has(foodAlertId), 'User A sees marked notification as read')
  assert.equal(
    storage.getItem(`${NOTIFICATION_READ_STORAGE_PREFIX}${userA}`),
    JSON.stringify([foodAlertId]),
    'User A read IDs are persisted under User A key',
  )

  // Simulate full browser refresh with a fresh store instance over the same storage
  const storeAfterRefresh = createNotificationReadStateStore({ storage })
  const reloadedA = storeAfterRefresh.getSnapshot(userA)
  assert.deepEqual(
    Array.from(reloadedA),
    [foodAlertId],
    'User A read state persists across refresh',
  )
  assert.equal(
    storeAfterRefresh.getSnapshot(userA),
    reloadedA,
    'Repeated getSnapshot calls return a referentially stable Set for useSyncExternalStore',
  )

  const derivedForA = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: 'e1', title: 'Feast', amount: 490, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: baseBudget,
    readIds: reloadedA,
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })
  assert.equal(
    derivedForA.find((n) => n.id === foodAlertId)?.read,
    true,
    'User A derived notification reflects User A read state',
  )

  // 7b. Logout clears in-memory state immediately without deleting User A persisted state
  let logoutNotified = 0
  const unsub = storeAfterRefresh.subscribe(() => {
    logoutNotified += 1
  })
  storeAfterRefresh.clearMemory()
  unsub()
  assert.equal(logoutNotified, 1, 'clearMemory notifies subscribers when clearing active user state')
  assert.equal(
    storeAfterRefresh.getSnapshot(null).size,
    0,
    'Logged-out / null user always returns empty read set',
  )
  assert.equal(
    storage.getItem(`${NOTIFICATION_READ_STORAGE_PREFIX}${userA}`),
    JSON.stringify([foodAlertId]),
    'Logout preserves User A persisted per-user read IDs',
  )

  // Anonymous / null-user writes must never persist
  const keysBeforeAnonWrite = Array.from(storage.map.keys()).sort()
  assert.equal(saveNotificationReadIds(null, ['notif-anon'], storage), false)
  assert.equal(markNotificationIdsRead(null, new Set([foodAlertId]), ['notif-anon'], storage).size, 0)
  assert.equal(storeAfterRefresh.markRead(null, ['notif-anon']).size, 0)
  assert.deepEqual(
    Array.from(storage.map.keys()).sort(),
    keysBeforeAnonWrite,
    'Anonymous writes do not create or modify any storage keys',
  )

  // 7c. Switching from User A to User B -> User B sees all unread (no leakage from User A or legacy key)
  // Test both after logout and direct A -> B switch without intermediate clearMemory
  const directSwitchStore = createNotificationReadStateStore({ storage })
  assert.equal(directSwitchStore.getSnapshot(userA).has(foodAlertId), true)
  const readIdsForB = directSwitchStore.getSnapshot(userB)
  assert.equal(readIdsForB.size, 0, 'User B does not inherit User A or legacy read IDs')

  const derivedForB = deriveNotifications({
    tasks: [],
    events: [],
    expenses: [
      { id: 'e1', title: 'Feast', amount: 490, currency: 'BDT', category: 'Food', date: dateInMonth },
    ],
    budget: baseBudget,
    readIds: readIdsForB,
    currency: 'BDT',
    convert: makeConvert('BDT'),
  })
  assert.equal(
    derivedForB.find((n) => n.id === foodAlertId)?.read,
    false,
    'User B sees identical derived notification as unread',
  )

  // 7d. User B marks different notifications read -> User A logging back in has ONLY User A read IDs
  directSwitchStore.markRead(userB, [taskAlertId])
  assert.deepEqual(
    Array.from(loadNotificationReadIds(userB, storage)),
    [taskAlertId],
    'User B persisted read IDs contain only User B notifications',
  )

  directSwitchStore.clearMemory()
  const userAReturning = directSwitchStore.getSnapshot(userA)
  assert.deepEqual(
    Array.from(userAReturning),
    [foodAlertId],
    'User A logging back in retains only User A read IDs and never sees User B read IDs',
  )
  assert.equal(userAReturning.has(taskAlertId), false)

  // 7e. Legacy cleanup deletes only legacy unscoped key, preserving all per-user keys
  clearLegacyNotificationReadStorage(storage)
  assert.equal(storage.getItem(LEGACY_NOTIFICATION_READ_STORAGE_KEY), null)
  assert.deepEqual(Array.from(loadNotificationReadIds(userA, storage)), [foodAlertId])
  assert.deepEqual(Array.from(loadNotificationReadIds(userB, storage)), [taskAlertId])

  // 7f. Malformed JSON / invalid entries & storage write failure isolation
  storage.setItem(`${NOTIFICATION_READ_STORAGE_PREFIX}corrupt-user`, '{bad-json')
  assert.equal(loadNotificationReadIds('corrupt-user', storage).size, 0)
  storage.setItem(`${NOTIFICATION_READ_STORAGE_PREFIX}mixed-user`, JSON.stringify(['ok-1', '', 42, null, 'ok-2']))
  assert.deepEqual(Array.from(loadNotificationReadIds('mixed-user', storage)), ['ok-1', 'ok-2'])

  const throwingStorage = {
    getItem() {
      return null
    },
    setItem() {
      throw new Error('QuotaExceededError')
    },
    removeItem() {
      throw new Error('SecurityError')
    },
  }
  const fallbackStore = createNotificationReadStateStore({ storage: throwingStorage })
  fallbackStore.markRead(userA, ['notif-memory-only'])
  assert.deepEqual(
    Array.from(fallbackStore.getSnapshot(userA)),
    ['notif-memory-only'],
    'In-memory fallback works for active user if storage quota throws',
  )
  assert.equal(
    fallbackStore.getSnapshot(userB).size,
    0,
    'In-memory fallback never leaks across account switch',
  )
  fallbackStore.markRead(userA, ['notif-memory-only'])
  fallbackStore.clearMemory()
  assert.equal(
    fallbackStore.getSnapshot(userA).size,
    0,
    'In-memory fallback is cleared immediately on logout',
  )
}
console.log('✓ User-scoped notification read-state isolation tests passed')

console.log('\n========================================')
console.log('All 7 notification test suites passed!')
console.log('========================================\n')
