import type { NextRequest } from 'next/server'
import { auth, clerkClient } from '@clerk/nextjs/server'
import { assertSameOrigin, accessResponse } from '@/lib/auth/policy'
import { clearedSessionResponse, revokedSessionResponse } from '@/lib/auth/clear-session'

export async function POST(request: NextRequest) {
  try { assertSameOrigin(request) }
  catch (error) { return accessResponse(error) }
  let hadSession = false
  let revoked = false
  try {
    const { sessionId } = await auth()
    if (sessionId) {
      hadSession = true
      const clerk = await clerkClient()
      const session = await clerk.sessions.getSession(sessionId)
      if (session.status === 'active') { await clerk.sessions.revokeSession(sessionId) }
    }
    revoked = true
  }
  catch { /* Clear browser credentials even if Clerk is temporarily unavailable. */ }
  // Revoke-only: the sign-out page still needs Clerk's own cookies for clerk.signOut().
  // Clear-Site-Data "cookies" covers the whole registrable domain, including Clerk's
  // Frontend API subdomain, so browser credentials are cleared by a later full call.
  const revokeOnly = request.headers.get('X-Session-Clear') === 'revoke-only'
  console.info('login_clear', { quick: request.headers.get('X-Quick-Exit') === '1', revokeOnly, hadSession, revoked })
  return revokeOnly ? revokedSessionResponse(revoked) : clearedSessionResponse(request, revoked)
}
