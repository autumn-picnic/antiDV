const prefix = 'xiaoan_guest_history_'

export function readHistoryState(key: string) {
  try { return sessionStorage.getItem(prefix + key) }
  catch { return null }
}

export function writeHistoryState(key: string, value: string | null) {
  try {
    if (value === null) { sessionStorage.removeItem(prefix + key) }
    else { sessionStorage.setItem(prefix + key, value) }
  }
  catch { /* The server can still restore the browser's current guest conversation. */ }
}

export const guestHistoryReturn = '/chat?guestHistory='
