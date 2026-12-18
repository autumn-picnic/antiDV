const test = require('node:test')
const assert = require('node:assert/strict')
const { answerLoginTab, beginLogin, lockReason, readLoginChoice, restoreLogin } = require('../lib/auth/login-retention.ts')
function storage() {
  const m = new Map()
  return { getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k), clear: () => m.clear() }
}
test.beforeEach(() => { global.sessionStorage = storage(); global.localStorage = storage() })
const now = Date.now()
test('default allows reload but locks a fresh tab without logging out the first', () => {
  beginLogin(false, now)
  assert.equal(restoreLogin(now, true), 'open')
  const original = global.sessionStorage
  assert.equal(restoreLogin(now, false), 'open')
  global.sessionStorage = storage()
  assert.equal(restoreLogin(now, false), 'locked')
  global.sessionStorage = original
  assert.equal(restoreLogin(now, false), 'open')
})
test('remember only the completed login, clear on exit', () => {
  beginLogin(true, now)
  assert.equal(restoreLogin(now, true), 'open')
  sessionStorage.clear()
  assert.equal(restoreLogin(now, false), 'open')
  assert.equal(restoreLogin(now + 1, false), 'locked')
  localStorage.clear()
  assert.equal(restoreLogin(now, false), 'locked')
})
test('no grant from stale choice, existing login or callback alone', () => {
  assert.equal(restoreLogin(now, true), 'locked')
  beginLogin(true, now)
  assert.equal(restoreLogin(now - 3600000, true), 'locked')
  beginLogin(true, now - 3600000)
  assert.equal(restoreLogin(now, true), 'locked')
})

test('a saved timestamp never extends the seven-day limit', () => {
  const old = now - 7 * 86400000
  localStorage.setItem('xiaoan.loginCreatedAt', String(old))
  assert.equal(restoreLogin(old, false), 'locked')
})
test('blocked storage fails closed', () => {
  global.sessionStorage = { setItem() { throw Error() }, getItem() { throw Error() } }
  assert.equal(beginLogin(true), false)
  assert.equal(restoreLogin(now, true), 'unavailable')
})
test('unchecking replaces the previous preference', () => {
  beginLogin(true, now)
  beginLogin(false, now)
  assert.equal(restoreLogin(now, true), 'open')
  sessionStorage.clear()
  assert.equal(restoreLogin(now, true), 'locked')
})

test('the stay-signed-in tick survives a remount between sign-in steps', () => {
  // Step 1 (/sign-in): the user ticks the box.
  beginLogin(true, now)
  // Step 2 (/sign-in/factor-one) remounts the page: restore before re-saving.
  const restored = readLoginChoice(now + 60000)
  assert.equal(restored, true)
  beginLogin(restored, now + 60000)
  // Login completes; the timestamp must go to localStorage so it survives a browser restart.
  assert.equal(restoreLogin(now + 90000, true), 'open')
  assert.equal(localStorage.getItem('xiaoan.loginCreatedAt'), String(now + 90000))
  sessionStorage.clear()
  assert.equal(restoreLogin(now + 90000, false), 'open')
})

test('a stale, unticked or unreadable choice is not restored', () => {
  assert.equal(readLoginChoice(now), false)
  beginLogin(false, now)
  assert.equal(readLoginChoice(now), false)
  beginLogin(true, now)
  assert.equal(readLoginChoice(now + 1800000), false)
  sessionStorage.setItem('xiaoan.loginChoice', '{')
  assert.equal(readLoginChoice(now), false)
  global.sessionStorage = { getItem() { throw Error() } }
  assert.equal(readLoginChoice(now), false)
})

test('a new tab borrows the login from an open tab of the same session', () => {
  beginLogin(false, now)
  assert.equal(restoreLogin(now, true), 'open')
  const tabA = global.sessionStorage
  const tabB = storage()
  global.sessionStorage = tabB
  assert.equal(restoreLogin(now, false), 'locked')
  assert.equal(lockReason(now), 'no_record')
  // Tab B asks, tab A answers from its own storage.
  global.sessionStorage = tabA
  const grant = answerLoginTab({ type: 'request', created: now }, now)
  assert.deepEqual(grant, { type: 'grant', created: now })
  global.sessionStorage = tabB
  assert.equal(answerLoginTab(grant, now), 'adopted')
  assert.equal(restoreLogin(now, false), 'open')
  // Still sessionStorage only: nothing survives once every tab is closed.
  assert.equal(localStorage.getItem('xiaoan.loginCreatedAt'), null)
  global.sessionStorage = storage()
  assert.equal(restoreLogin(now, false), 'locked')
})

test('signing in again in one tab reopens other tabs instead of locking them out', () => {
  beginLogin(false, now)
  restoreLogin(now, true)
  const tabB = global.sessionStorage
  // Tab A signs in again: new Clerk session, so tab B's old grant no longer matches.
  const later = now + 60000
  global.sessionStorage = storage()
  beginLogin(false, later)
  assert.equal(restoreLogin(later, true), 'open')
  const grant = answerLoginTab({ type: 'request', created: later }, later)
  global.sessionStorage = tabB
  assert.equal(restoreLogin(later, false), 'locked')
  assert.equal(lockReason(later), 'mismatch')
  assert.equal(answerLoginTab(grant, later), 'adopted')
  assert.equal(restoreLogin(later, false), 'open')
})

test('tab messages never unlock another, expired or unheld session', () => {
  const old = now - 7 * 86400000
  // No tab holds a grant: requests go unanswered.
  assert.equal(answerLoginTab({ type: 'request', created: now }, now), null)
  // A grant for a different session is ignored.
  assert.equal(answerLoginTab({ type: 'grant', created: now + 1 }, now), null)
  assert.equal(restoreLogin(now, false), 'locked')
  // Expired sessions are neither granted nor adopted.
  sessionStorage.setItem('xiaoan.loginCreatedAt', String(old))
  assert.equal(answerLoginTab({ type: 'request', created: old }, old), null)
  sessionStorage.clear()
  assert.equal(answerLoginTab({ type: 'grant', created: old }, old), null)
  assert.equal(lockReason(old), 'expired')
  // Malformed messages are ignored.
  for (const message of [null, 'grant', { type: 'grant' }, { type: 'other', created: now }]) {
    assert.equal(answerLoginTab(message, now), null)
  }
  assert.equal(answerLoginTab({ type: 'grant', created: now }, undefined), null)
  assert.equal(restoreLogin(now, false), 'locked')
})

test('lock reason reports unavailable storage', () => {
  global.sessionStorage = { getItem() { throw Error() } }
  assert.equal(lockReason(now), 'unavailable')
})
