// Only a creation timestamp is stored. Clerk still authenticates every request.
const pending = 'xiaoan.loginChoice'
export const retained = 'xiaoan.loginCreatedAt'
const week = 7 * 24 * 60 * 60 * 1000

export function beginLogin(remember: boolean, now = Date.now()) {
  try {
    sessionStorage.setItem(pending, JSON.stringify({ remember, now }))
    return true
  }
  catch { return false }
}

/**
 * The "stay signed in" choice made earlier in this tab's sign-in flow.
 * Clerk's multi-step sign-in (/sign-in → /sign-in/factor-one, SSO callback) remounts
 * the page, so component state alone loses the tick; restore it from the pending choice.
 * Uses the same 30-minute window as restoreLogin so a stale choice is never revived.
 */
export function readLoginChoice(now = Date.now()) {
  try {
    const raw = sessionStorage.getItem(pending)
    const choice = raw && JSON.parse(raw)
    return choice?.remember === true && Number.isFinite(choice.now) && now - choice.now < 1800000
  }
  catch { return false }
}

function withinWeek(created: number, now: number) {
  return Number.isFinite(created) && created > 0 && now - created < week
}

export function restoreLogin(created: number, completed: boolean) {
  const stamp = String(created)
  try {
    if (!withinWeek(created, Date.now())) { return 'locked' }
    if (completed) {
      const raw = sessionStorage.getItem(pending)
      sessionStorage.removeItem(pending)
      const choice = raw && JSON.parse(raw)
      if (choice && created >= choice.now - 30000 && Date.now() - choice.now < 1800000) {
        localStorage.removeItem(retained)
        sessionStorage.removeItem(retained)
        const store = choice.remember === true ? localStorage : sessionStorage
        store.setItem(retained, stamp)
      }
    }
    return sessionStorage.getItem(retained) === stamp || localStorage.getItem(retained) === stamp ? 'open' : 'locked'
  }
  catch { return 'unavailable' }
}

export type LockReason = 'expired' | 'no_record' | 'mismatch' | 'unavailable'

/**
 * Why restoreLogin returned 'locked', for diagnostics only (no identifiers are logged):
 * expired — the Clerk session is past the 7-day limit;
 * no_record — this tab has no saved choice (fresh tab or browser restart without "stay signed in");
 * mismatch — a saved choice exists but belongs to an earlier Clerk session (another tab signed in again).
 */
export function lockReason(created: number, now = Date.now()): LockReason {
  if (!withinWeek(created, now)) { return 'expired' }
  try {
    return sessionStorage.getItem(retained) === null && localStorage.getItem(retained) === null ? 'no_record' : 'mismatch'
  }
  catch { return 'unavailable' }
}

/**
 * Tabs of one browser share the Clerk session but not sessionStorage. While at least one tab
 * of the current session is open, a new tab may copy its grant into its own sessionStorage, so
 * "not remembered" still ends once every tab is closed. Grants only match the receiving tab's own
 * current Clerk session, so they cannot unlock a different or expired session.
 */
export const loginTabsChannel = 'xiaoan.login-tabs'
export interface LoginTabMessage { type: 'request' | 'grant', created: number }

export function answerLoginTab(message: unknown, created: number | undefined, now = Date.now()): LoginTabMessage | 'adopted' | null {
  if (!message || typeof message !== 'object' || !created || !withinWeek(created, now)) { return null }
  const { type, created: claimed } = message as Partial<LoginTabMessage>
  if (claimed !== created) { return null }
  const stamp = String(created)
  try {
    const held = sessionStorage.getItem(retained) === stamp || localStorage.getItem(retained) === stamp
    if (type === 'request') { return held ? { type: 'grant', created } : null }
    if (type === 'grant' && !held) {
      sessionStorage.setItem(retained, stamp)
      return 'adopted'
    }
  }
  catch { /* Storage disabled: restoreLogin reports 'unavailable'. */ }
  return null
}
