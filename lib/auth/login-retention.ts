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

export function restoreLogin(created: number, completed: boolean) {
  const stamp = String(created)
  try {
    if (!Number.isFinite(created) || Date.now() - created >= week) { return 'locked' }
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
