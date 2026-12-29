import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import type { NextRequest } from 'next/server'
import { BackendError, fetchBackend } from '@/lib/backend'
import { optionalActor } from '@/lib/auth/server'
import { AccessError } from '@/lib/auth/policy'

const deletionReceipt = 'xiaoan_deletion_receipt'
const cookieNames = new Set(['xiaoan_guest', 'xiaoan_current', 'xiaoan_session'])

function allowedMethods(path: string): string[] {
  if (path === '/v1/me') { return ['DELETE'] }
  if (path === '/v1/me/deletion') { return ['GET'] }
  if (path === '/v1/me/memory/profile') { return ['GET'] }
  if (path === '/v1/me/memory/profile/actions') { return ['POST'] }
  if (path === '/v1/privacy/options') { return ['GET'] }
  if (path === '/v1/me/privacy' || path === '/v1/me/privacy/manual') { return ['GET', 'PATCH'] }
  if (/^\/v1\/me\/privacy\/(?:region|nickname|preferences)$/.test(path)) { return ['PATCH'] }
  if (/^\/v1\/conversations\/[a-zA-Z0-9_-]+\/policy$/.test(path)) { return ['GET', 'PATCH'] }
  if (/^\/v1\/conversations\/[a-zA-Z0-9_-]+\/memory$/.test(path)) { return ['GET'] }
  if (/^\/v1\/conversations\/[a-zA-Z0-9_-]+\/memory\/actions$/.test(path)) { return ['POST'] }
  if (path === '/v1/config/models') { return ['GET'] }
  if (path === '/v1/conversations') { return ['GET', 'POST'] }
  if (path === '/v1/conversations/bootstrap') { return ['POST'] }
  if (path === '/v1/me/claim-guest') { return ['POST'] }
  if (/^\/v1\/conversations\/(?:current|[a-zA-Z0-9_-]+)$/.test(path)) { return ['GET', 'DELETE'] }
  if (/^\/v1\/conversations\/[a-zA-Z0-9_-]+\/responses(?:\/stream)?$/.test(path)) { return ['POST'] }
  return []
}

function isGuestChatRequest(method: string, path: string) {
  return method === 'POST' && (path === '/v1/conversations' || path === '/v1/conversations/bootstrap'
    || /^\/v1\/conversations\/[a-zA-Z0-9_-]+\/responses(?:\/stream)?$/.test(path))
}

function decodeBase64Json(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  }
  catch { return null }
}

function verifyBotVerdict(token: string | null, path: string, guest: string, secret: string) {
  if (!token || token.length > 2048 || !secret) { return null }
  const parts = token.split('.')
  if (parts.length !== 3) { return null }
  const [encodedHeader, encodedPayload, encodedSignature] = parts
  const header = decodeBase64Json(encodedHeader)
  const claims = decodeBase64Json(encodedPayload)
  if (header?.alg !== 'HS256' || header.typ !== 'JWT' || !claims) { return null }
  const expected = createHmac('sha256', secret).update(`${encodedHeader}.${encodedPayload}`).digest('base64url')
  const actualBytes = Buffer.from(encodedSignature)
  const expectedBytes = Buffer.from(expected)
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) { return null }
  const now = Math.floor(Date.now() / 1000)
  if (claims.iss !== 'xiaoan-edge' || claims.aud !== 'xiaoan-bot-verdict' || claims.path !== path
    || claims.sub !== createHash('sha256').update(guest).digest('hex')
    || !['allow', 'verified'].includes(String(claims.bot))
    || typeof claims.iat !== 'number' || typeof claims.exp !== 'number'
    || !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)
    || claims.iat > now + 5 || claims.exp < now || claims.exp - claims.iat > 60) { return null }
  return String(claims.bot)
}

function guestCheck(path: string, guest: string, bot: string, secret: string) {
  const now = Math.floor(Date.now() / 1000)
  const encodedHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const encodedPayload = Buffer.from(JSON.stringify({
    iss: 'xiaoan-gateway', aud: 'xiaoan-guest-check', path,
    sub: createHash('sha256').update(guest).digest('hex'), bot, iat: now, exp: now + 30,
  })).toString('base64url')
  const input = `${encodedHeader}.${encodedPayload}`
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`
}

/** Same-origin gateway. Cookie paths remain /v1; no user-hash identity translation. */
export async function proxyChatflow(request: NextRequest) {
  const path = request.nextUrl.pathname
  const allowed = allowedMethods(path)
  if (!allowed.length) { return Response.json({ detail: 'Not found' }, { status: 404 }) }
  if (!allowed.includes(request.method)) {
    return Response.json({ detail: 'Method not allowed' }, { status: 405, headers: { Allow: allowed.join(', ') } })
  }
  const headers = new Headers()
  const origin = request.headers.get('origin')
  if (request.method !== 'GET') {
    const expected = process.env.FRONTEND_ORIGIN || request.nextUrl.origin
    if (origin !== expected || request.headers.get('sec-fetch-site') === 'cross-site') {
      return Response.json({ detail: 'Origin not allowed' }, { status: 403 })
    }
  }
  // Preserve the browser Origin: the backend must explicitly allow the frontend domain.
  if (origin) { headers.set('Origin', origin) }
  for (const name of ['content-type', 'accept']) {
    const value = request.headers.get(name)
    if (value) { headers.set(name, value) }
  }
  // Azure appends the actual connecting IP on the right; earlier values can be forged.
  const contextSecret = process.env.FEEDBACK_CONTEXT_SECRET
  const captureContext = request.method === 'POST' && (path === '/v1/conversations' || /\/responses(?:\/stream)?$/.test(path))
  if (captureContext && contextSecret && process.env.CONTAINER_APP_NAME) {
    const ip = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || ''
    if (isIP(ip)) {
      const context: Record<string, string> = { ip, source: 'azure-ingress' }
      try {
        // Best effort only: timeout/failure must not prevent sending the user's message.
        const geo = await fetch(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`, {
          signal: AbortSignal.timeout(1200), cache: 'no-store', redirect: 'error',
        })
        if (geo.ok) {
          const data = await geo.json()
          if (data.ip === ip) {
            for (const key of ['country', 'region', 'city']) {
              if (typeof data[key] === 'string') { context[key] = data[key].slice(0, 200) }
            }
            context.source = 'geojs-ip-geolocation'
          }
        }
      } catch { /* Retain the IP even when geolocation is unavailable. */ }
      const encoded = JSON.stringify(context)
      headers.set('x-xiaoan-feedback-context', encoded)
      headers.set('x-xiaoan-feedback-signature', createHmac('sha256', contextSecret).update(encoded).digest('hex'))
    }
  }
  const cookies = request.cookies.getAll().filter(cookie => cookieNames.has(cookie.name))
  if (cookies.length) { headers.set('Cookie', cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ')) }
  try {
    const receipt = path === '/v1/me/deletion' ? request.cookies.get(deletionReceipt)?.value : undefined
    const actor = receipt ? await optionalActor().catch(() => null) : await optionalActor()
    if ((path === '/v1/me' || path === '/v1/me/deletion') && !actor && !receipt) {
      throw new AccessError(401, '请先登录')
    }
    if (receipt) { headers.set('Cookie', `${deletionReceipt}=${receipt}`) }
    if (!actor && isGuestChatRequest(request.method, path)) {
      const guest = request.cookies.get('xiaoan_guest')?.value || ''
      const bot = verifyBotVerdict(request.headers.get('x-xiaoan-bot-verdict'), path, guest, process.env.BOT_VERIFICATION_SECRET || '')
      if (bot && contextSecret) { headers.set('x-xiaoan-guest-check', guestCheck(path, guest, bot, contextSecret)) }
    }
    let body: BodyInit | undefined
    if (path === '/v1/me') {
      const input = await request.json().catch(() => null)
      if (!input || input.confirmation !== 'DELETE' || Object.keys(input).length !== 1) {
        return Response.json({ detail: '请确认删除账号' }, { status: 422 })
      }
      body = JSON.stringify({ confirmation: 'DELETE' })
      headers.set('Content-Type', 'application/json')
    }
    else if (['POST', 'PATCH'].includes(request.method)) { body = await request.arrayBuffer() }
    if ((path === '/v1/me/claim-guest' || path.startsWith('/v1/me/privacy') || path.startsWith('/v1/me/memory/')) && !actor) { throw new AccessError(401, '请先登录') }
    if (actor) { headers.set('Authorization', `Bearer ${actor.token}`) }
    // Signed-in chats use account identity; guests retain their own credentials.
    if (actor && !receipt && path !== '/v1/me/claim-guest') { headers.delete('Cookie')
      const current = request.cookies.get('xiaoan_current')?.value
      if (current) { headers.set('Cookie', `xiaoan_current=${current}`) }
    }
    const response = await fetchBackend(`${path}${request.nextUrl.search}`, {
      method: request.method,
      headers,
      body,
      signal: request.signal,
    })
    if (request.method === 'DELETE' && response.ok && /^\/v1\/conversations\/[a-zA-Z0-9_-]+$/.test(path)) {
      const pathId = path.split('/').at(-1)
      const conversationId = pathId === 'current' ? request.cookies.get('xiaoan_current')?.value : pathId
      if (conversationId) {
        try {
          const { deleteConversationFailures } = await import('@/lib/feedback/failure-repository')
          const { guestCredentialHash } = await import('@/lib/feedback/data-owner')
          await deleteConversationFailures(conversationId, actor?.userId ?? null, actor ? null : guestCredentialHash(request))
        }
        catch { console.warn('conversation_failure_cleanup_pending_expiry') }
      }
    }
    const responseHeaders = new Headers({
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'Content-Type': response.headers.get('content-type') || 'application/json',
    })
    const retryAfter = response.headers.get('Retry-After')
    if (retryAfter) { responseHeaders.set('Retry-After', retryAfter) }
    // Node 22 Headers keeps multiple Set-Cookie lines separate (including Expires commas).
    for (const cookie of response.headers.getSetCookie()) {
      if (cookieNames.has(cookie.slice(0, cookie.indexOf('='))) || (path === '/v1/me' && cookie.startsWith(`${deletionReceipt}=`))) { responseHeaders.append('Set-Cookie', cookie) }
    }
    return new Response(response.body, { status: response.status, headers: responseHeaders })
  }
  catch (error) {
    return Response.json({ detail: error instanceof BackendError || error instanceof AccessError ? error.message : '聊天服务暂时不可用' }, {
      status: error instanceof BackendError || error instanceof AccessError ? error.status : 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
}
