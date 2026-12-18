'use client'
import { useClerk } from '@clerk/nextjs'
import { useCallback, useEffect, useRef, useState } from 'react'

import { leaveForNeutralSite } from '@/lib/quick-exit'

function withTimeout<T>(promise: Promise<T>) {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000))])
}

/**
 * Sign-out is complete when Clerk no longer reports a session. A sign-out request can be
 * rejected because the browser has no Clerk session left (e.g. account deletion already
 * cleared site data, or a retry); reload the client and judge by its actual state.
 */
async function clerkSignedOut(clerk: ReturnType<typeof useClerk>) {
  try {
    // A callback replaces Clerk's default navigation to afterSignOutUrl ('/'): the exit page
    // must stay on screen until it leaves for the neutral site, not flash the XiaoAn homepage.
    await withTimeout(clerk.signOut(async () => {}))
    return true
  }
  catch {
    try { await withTimeout(clerk.client?.reload?.() ?? Promise.resolve()) }
    catch { /* Judge by the state Clerk already has. */ }
    return !clerk.session
  }
}

export default function SessionExit() {
  const clerk = useClerk()
  const running = useRef(false)
  const [error, setError] = useState(false)
  const cleanup = useCallback(async () => {
    if (running.current) { return }
    running.current = true
    setError(false)
    try {
      // 1. Revoke the session server-side while the credential is still available.
      //    Revoke-only: Clear-Site-Data here would also wipe Clerk's own cookies
      //    (same registrable domain) and make clerk.signOut() fail with 401 signed_out.
      const response = await fetch('/api/session/clear', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'X-Session-Clear': 'revoke-only' },
        signal: AbortSignal.timeout(8000),
      })
      const result = await response.json()
      if (!response.ok || !result.revoked) { throw new Error('Sign-out incomplete') }
      // 2. Clerk clears its own frontend-domain state. Do not reload a provider page afterwards.
      if (!await clerkSignedOut(clerk)) { throw new Error('Clerk sign-out incomplete') }
      localStorage.clear()
      sessionStorage.clear()
      // 3. Only now clear every cookie, storage and cache entry for the site.
      const cleared = await fetch('/api/session/clear', { method: 'POST', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(8000) })
      if (!cleared.ok) { throw new Error('Cleanup incomplete') }
      leaveForNeutralSite()
    }
    catch { setError(true) }
    finally { running.current = false }
  }, [clerk])
  useEffect(() => { void cleanup() }, [cleanup])
  return (
    <main className='min-h-screen bg-white p-8 text-gray-800' aria-live='polite'>
      <p>{error ? '连接暂时不可用，退出尚未完全确认。' : '正在退出…'}</p>
      {error && <div className='mt-4 flex gap-6'>
        <button type='button' onClick={() => void cleanup()} className='underline'>重试退出</button>
        <button type='button' onClick={leaveForNeutralSite} className='underline'>立即离开</button>
      </div>}
    </main>
  )
}
