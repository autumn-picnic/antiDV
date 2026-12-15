export const weatherUrl = 'https://www.weather.com.cn/'
const exitKey = 'xiaoan.quickExitAt'

export function markQuickExit() {
  try { sessionStorage.setItem(exitKey, String(Date.now())) } catch {}
}

export function leaveForWeather() {
  // Session revocation also clears origin storage via Clear-Site-Data.
  markQuickExit()
  const meta = document.createElement('meta')
  meta.name = 'referrer'
  meta.content = 'no-referrer'
  document.head.append(meta)
  window.location.replace(weatherUrl)
}

// Runs in <head>, before sensitive server-rendered content can paint.
export const exitHistoryScript = `(() => {
  const key = ${JSON.stringify(exitKey)}
  const root = document.documentElement
  const navigation = performance.getEntriesByType('navigation')[0]
  const started = performance.timeOrigin
  const isExit = location.pathname.replace(/\\/$/, '') === '/exit'
  function restore(entryTime) {
    let exited
    try { exited = Number(sessionStorage.getItem(key)) } catch { exited = Infinity }
    if (exited && entryTime <= exited) {
      root.style.visibility = 'hidden'
      const meta = document.createElement('meta')
      meta.name = 'referrer'
      meta.content = 'no-referrer'
      document.head.append(meta)
      location.replace(${JSON.stringify(weatherUrl)})
      return false
    }
    root.style.visibility = ''
    return true
  }
  if (navigation?.type === 'back_forward' && !restore(history.state?.xiaoanVisitAt || 0)) return
  addEventListener('pagehide', () => {
    root.style.visibility = 'hidden'
    if (isExit) {
      try { sessionStorage.setItem(key, String(Date.now())) } catch {}
    } else {
      history.replaceState({ ...history.state, xiaoanVisitAt: started }, '')
    }
  })
  addEventListener('pageshow', event => {
    if (event.persisted) restore(started)
  })
})()`
