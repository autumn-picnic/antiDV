const test = require('node:test')
const assert = require('node:assert/strict')
const { beginLogin, restoreLogin } = require('../lib/auth/login-retention.ts')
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
