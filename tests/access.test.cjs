const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { createHmac } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { NextRequest } = require('next/server')
let authState, liveSession, user, token, queryRows, queryCalls, revoked, failClerk, guestStatus, guestCalls
function reset() {
  authState = { userId: 'user_alice', sessionId: 'sess_1', getToken: async () => token }
  liveSession = { status: 'active', userId: 'user_alice' }
  user = { publicMetadata: {}, banned: false, locked: false, primaryEmailAddressId: 'email_1', emailAddresses: [{ id: 'email_1', emailAddress: 'autumnpicnic@proton.me', verification: { status: 'verified' } }] }
  guestStatus = 200; guestCalls = []
  token = 'session-token'; queryRows = []; queryCalls = []; revoked = []; failClerk = false
}
reset()
const db = { query: async (sql, values) => { queryCalls.push({ sql, values }); return { rows: queryRows } }, connect: async () => ({ query: db.query, release() {} }) }
const clerk = {
  sessions: {
    getSession: async () => { if (failClerk) throw new Error('credential error'); return liveSession },
    revokeSession: async id => { revoked.push(id); return {} },
  },
  users: {
    getUser: async () => user,
    getUserList: async () => ({ data: [] }),
  },
}
const cache = new Map()
function load(file) {
  const filename = path.resolve(__dirname, '..', file)
  if (cache.has(filename)) return cache.get(filename).exports
  const mod = new Module(filename, module)
  cache.set(filename, mod)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalRequire = mod.require.bind(mod)
  mod.require = name => {
    if (name === '@/lib/backend') return { BackendError: class BackendError extends Error {}, fetchBackend: async (path, init) => { guestCalls.push({ path, init }); return guestStatus === 204 ? new Response(null, { status: 204 }) : Response.json({ conversation_id: 'c1' }, { status: guestStatus }) } }
    if (name === 'server-only') return {}
    if (name === '@clerk/nextjs/server') return { auth: async () => authState, clerkClient: async () => clerk }
    if (name === './database' || name === '@/lib/feedback/database') return { feedbackDatabase: () => db }
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`)
    if (name.startsWith('.')) return load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), name + '.ts')))
    return originalRequire(name)
  }
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
  return mod.exports
}
const { requireActor, optionalActor } = load('lib/auth/server.ts')
const { roleFromMetadata, assertAdmin } = load('lib/auth/policy.ts')
const { validateReview } = load('lib/feedback/validation.ts')
const repository = load('lib/feedback/repository.ts')
const feedback = load('app/api/feedback/route.ts')
const reviews = load('app/api/reviews/route.ts')
const contact = load('app/api/contact/route.ts')
const failures = load('app/api/feedback/failures/route.ts')
const feedbackExport = load('app/api/feedback/export/route.ts')
const clear = load('app/api/session/clear/route.ts')
const originalOrigin = process.env.FRONTEND_ORIGIN
afterEach(() => { reset(); if (originalOrigin === undefined) delete process.env.FRONTEND_ORIGIN; else process.env.FRONTEND_ORIGIN = originalOrigin })
const actor = { userId: 'user_alice', sessionId: 'sess_1', role: 'user', token: 'session-token' }
function req(url, init = {}) { return new NextRequest(`https://site.example${url}`, init) }

const failedInput = { id: 'f1', conversationId: null, responseId: null, question: '原始失败输入', stage: 'create_conversation', status: 503, reason: '服务不可用；HTTP 503', code: null }
function failureRequest(body = failedInput, origin = 'https://site.example') {
  return req('/api/feedback/failures', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body) })
}

test('failed sends persist independently of the backend and derive account identity server-side', async () => {
  const response = await failures.POST(failureRequest())
  assert.equal(response.status, 200)
  assert.equal(guestCalls.length, 0)
  assert.deepEqual(queryCalls[0].values, ['f1', 'user_alice', null, null, failedInput.question, 'create_conversation', 503, failedInput.reason, null, null])
  assert.match(queryCalls[0].sql, /ON CONFLICT \(id\) DO NOTHING/)
})

test('guest failure before conversation creation needs no backend credential or turn', async () => {
  authState = { userId: null, sessionId: null }
  assert.equal((await failures.POST(failureRequest())).status, 200)
  assert.equal(queryCalls[0].values[1], null)
  assert.equal(guestCalls.length, 0)
})

test('failure writes reject cross-origin, spoofed identity, invalid inputs and revoked sessions', async () => {
  assert.equal((await failures.POST(failureRequest(failedInput, 'https://evil.example'))).status, 403)
  for (const change of [{ userId: 'victim' }, { question: '' }, { question: '字'.repeat(4001) }, { status: 200 }, { status: -1 }, { stage: 'completed' }, { reason: '字'.repeat(501) }, { code: '<secret>' }, { conversationId: '../private' }]) {
    assert.equal((await failures.POST(failureRequest({ ...failedInput, ...change }))).status, 400)
  }
  liveSession.status = 'revoked'
  assert.equal((await failures.POST(failureRequest())).status, 401)
  assert.equal(queryCalls.length, 0)
})

test('failure reads require designated verified admin before any database access', async () => {
  assert.equal((await failures.GET(req('/api/feedback/failures'))).status, 403)
  user.publicMetadata.role = 'admin'
  user.emailAddresses[0].emailAddress = 'other@example.com'
  assert.equal((await failures.GET(req('/api/feedback/failures'))).status, 403)
  assert.equal(queryCalls.length, 0)
  user.emailAddresses[0].emailAddress = 'autumnpicnic@proton.me'
  queryRows = Array.from({ length: 51 }, (_, index) => ({ id: `f${index}`, question: '失败输入', comment: '失败原因' }))
  const response = await failures.GET(req('/api/feedback/failures?offset=50'))
  const page = await response.json()
  assert.equal(page.items.length, 50)
  assert.equal(page.nextOffset, 100)
  assert.deepEqual(queryCalls[1].values, [50])
  assert.match(queryCalls[2].sql, /xiaoan_failure_admin_access/)
  assert.equal(queryCalls.at(-1).sql, 'COMMIT')
})

test('role is user by default; only exact server metadata admin grants access', () => {
  for (const role of [undefined, 'Admin', true, 'org:admin', 'user']) assert.equal(roleFromMetadata({ role }), 'user')
  assert.equal(roleFromMetadata({ role: 'admin' }), 'admin')
  assert.throws(() => assertAdmin(actor), e => e.status === 403)
})
test('signed-out user has no actor', async () => {
  authState = { userId: null, sessionId: null }
  await assert.rejects(requireActor(), e => e.status === 401)
})
test('revoked session denied even if JWT still has user and session IDs', async () => {
  liveSession.status = 'revoked'
  await assert.rejects(requireActor(), e => e.status === 401)
})
test('session ownership mismatch and banned account denied', async () => {
  liveSession.userId = 'user_bob'
  await assert.rejects(requireActor(), e => e.status === 401)
  liveSession.userId = 'user_alice'; user.banned = true
  await assert.rejects(requireActor(), e => e.status === 403)
})
test('admin role checked live; demotion applies to next request', async () => {
  user.publicMetadata.role = 'admin'
  assert.equal((await requireActor(true)).role, 'admin')
  user.publicMetadata.role = 'user'
  await assert.rejects(requireActor(true), e => e.status === 403)
})
test('regular user cannot read admin feedback API; DB is not touched', async () => {
  const response = await feedback.GET(req('/api/feedback'))
  assert.equal(response.status, 403); assert.equal(queryCalls.length, 0)
})
test('anonymous admin API request returns 401, not data', async () => {
  authState = { userId: null, sessionId: null }
  const response = await feedback.GET(req('/api/feedback'))
  assert.equal(response.status, 401); assert.equal(queryCalls.length, 0)
})
test('admin list reads conversations and commits an audit entry', async () => {
  user.publicMetadata.role = 'admin'
  queryRows = [{ id: 'c1' }]
  const response = await feedback.GET(req('/api/feedback'))
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).items, [{ id: 'c1' }])
  assert(queryCalls.some(q => q.sql.includes('xiaoan_admin_access') && q.values[0] === 'user_alice'))
  assert.equal(queryCalls.at(-1).sql, 'COMMIT')
})
test('admin user groups count visible conversations and are paginated', async () => {
  user.publicMetadata.role = 'admin'
  queryRows = Array.from({ length: 51 }, (_, i) => ({ userId: i ? `user_${i}` : null, conversationCount: 2 }))
  const originalGetUserList = clerk.users.getUserList
  let lookup
  clerk.users.getUserList = async (params) => {
    lookup = params
    return { data: [
      { id: 'user_2', unsafeMetadata: { xiaoanNickname: ' 小岛 ' }, username: null },
      { id: 'user_1', unsafeMetadata: { xiaoanNickname: '别名' }, username: ' clerk-name ' },
    ] }
  }
  const response = await feedback.GET(req('/api/feedback?view=users&offset=50')).finally(() => {
    clerk.users.getUserList = originalGetUserList
  })
  assert.equal(response.status, 200)
  const page = await response.json()
  assert.equal(page.items.length, 50)
  assert.deepEqual(lookup, { userId: queryRows.slice(1, 50).map(row => row.userId), limit: 49 })
  assert.deepEqual(page.items.slice(0, 4), [
    { userId: null, displayName: null, conversationCount: 2 },
    { userId: 'user_1', displayName: 'clerk-name', conversationCount: 2 },
    { userId: 'user_2', displayName: null, conversationCount: 2 },
    { userId: 'user_3', displayName: null, conversationCount: 2 },
  ])
  assert.equal(page.nextOffset, 100)
  assert.match(queryCalls[1].sql, /GROUP BY u\.clerk_user_id/)
  assert.match(queryCalls[1].sql, /c\.user_id IS NULL AND c\.expires_at>/)
  assert.deepEqual(queryCalls[1].values, [50])
  assert.equal(queryCalls.at(-1).sql, 'COMMIT')
})
test('admin conversation list filters registered users and guests without dropping the visibility condition', async () => {
  user.publicMetadata.role = 'admin'
  for (const userId of ['user_alice', '']) {
    queryCalls = []
    const response = await feedback.GET(req(`/api/feedback?userId=${userId}&offset=50`))
    assert.equal(response.status, 200)
    assert.match(queryCalls[1].sql, /u\.status='active'/)
    assert(queryCalls[1].sql.includes("AND u.clerk_user_id IS NOT DISTINCT FROM NULLIF($2, '')"))
    assert.deepEqual(queryCalls[1].values, [50, userId])
  }
})
test('Feedback detail consolidates equivalent Debug fields and preserves conflicting values', async () => {
  user.publicMetadata.role = 'admin'
  const boundary = { status: 'ready', boundaries_status: 'ready', needs_status: 'unknown', catalog_mismatches: ['one'] }
  const duplicate = {
    resource_boundaries: boundary,
    memory: { status: 'ready', turn_boundary: { ...boundary } },
    output_guard: { status: 'allow', passed: true, delivery_kind: 'repaired', attempts: [{ action: 'ALLOW', verdict: 'allow' }] },
    route: { method: 'jev' },
    experimental_decision_providers: { router: 'jev', safety: 'llm' },
  }
  const legacy = {
    memory: { turn_boundary: { status: 'ready' } },
    output_guard: { passed: false, attempts: [{ action: 'BLOCK' }, { execution_status: 'unavailable' }] },
    experimental_decision_providers: { router: 'legacy' },
  }
  const conflict = {
    resource_boundaries: { status: 'failed', boundaries_status: 'ready' },
    memory: { turn_boundary: { status: 'other' } },
    output_guard: { status: 'allow', passed: false, attempts: [{ action: 'ALLOW', verdict: 'block' }] },
    route: { method: 'jev' },
    experimental_decision_providers: { router: 'legacy' },
  }
  const original = structuredClone([duplicate, legacy, conflict])
  queryRows = [duplicate, legacy, conflict].map(debug => ({ debug }))
  const response = await feedback.GET(req('/api/feedback?conversationId=c1'))
  assert.equal(response.status, 200)
  const { items } = await response.json()
  assert.deepEqual(items.map(row => row.debug), [
    {
      resource_boundaries: { boundaries_status: 'ready', needs_status: 'unknown', catalog_mismatches: ['one'] },
      memory: { status: 'ready' },
      output_guard: { status: 'allow', delivery_kind: 'repaired', attempts: [{ verdict: 'allow' }] },
      route: { method: 'jev' },
      experimental_decision_providers: { safety: 'llm' },
    },
    {
      resource_boundaries: { boundaries_status: 'ready' },
      memory: {},
      output_guard: { status: 'block', attempts: [{ verdict: 'block' }, { execution_status: 'unavailable' }] },
      route: { method: 'legacy' },
      experimental_decision_providers: {},
    },
    conflict,
  ])
  assert.deepEqual(queryRows.map(row => row.debug), original)
})

test('analysis detail returns requested Debug groups for authorized conversations', async () => {
  user.publicMetadata.role = 'admin'
  queryRows = [
    { responseId: 'r1', debug: { timings: { total_ms: 42 }, output_guard: { status: 'allow' } } },
    { responseId: 'r2', debug: { diagnostics: { stage: 'response', code: 'content_filter' } } },
    { responseId: 'r3', debug: null },
  ]
  const response = await feedback.GET(req('/api/feedback?conversationId=c1'))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { items: queryRows, nextOffset: null })
  const query = queryCalls.find(q => q.sql.includes('AS question'))
  assert.ok(query)
  assert.match(query.sql, /CROSS JOIN LATERAL \(SELECT t\.content::jsonb AS doc OFFSET 0\) j/)
  assert.match(query.sql, /j\.doc->>'user' AS question/)
  assert.doesNotMatch(query.sql, /user_original|assistant_original|->'reasoning'|->'ip'|->'city'/)
  assert.doesNotMatch(query.sql, /t\.content->/)
  assert.match(query.sql, /COALESCE\(j\.doc->>'feedback_answer', j\.doc->>'assistant'\) AS answer/)
  assert.match(query.sql, /jsonb_typeof\(j\.doc->'debug'\)='object' THEN j\.doc->'debug'/)
  const selected = query.sql.match(/WHERE field.key IN \(([^)]+)\)/)[1]
  assert.deepEqual([...selected.matchAll(/'([^']+)'/g)].map(match => match[1]), [
    'timings', 'safety', 'route', 'ground', 'models', 'output_guard',
    'state', 'router_context', 'redaction', 'capsule_issues',
    'memory_advice', 'experimental_decision_providers', 'resource_boundaries',
    'memory_content', 'user_profile', 'answer_requests', 'memory',
    'diagnostics', 'error',
  ])
  assert.deepEqual(query.values, ['c1', 0])
  assert(queryCalls.some(q => q.sql.includes('xiaoan_admin_access') && q.values[1] === 'read_conversation'))
  assert.equal(queryCalls.at(-1).sql, 'COMMIT')
})
test('review rejects forged user/transcript/role, invalid score and long comment', () => {
  const valid = { conversationId: 'c1', responseId: 'r1', score: 4, comment: '更具体一些' }
  assert.equal(validateReview(valid).score, 4)
  for (const data of [{ ...valid, userId: 'other' }, { ...valid, chatList: [] }, { ...valid, role: 'admin' }, { ...valid, score: 0 }, { ...valid, score: 6 }, { ...valid, score: 1.5 }, { ...valid, comment: 'a'.repeat(501) }]) assert.throws(() => validateReview(data), e => e.status === 400)
})
test('review ownership and completed answer checked in same parameterized write', async () => {
  queryRows = [{ responseId: 'r1', score: 4, comment: 'test' }]
  await repository.saveReview(actor, { conversationId: 'c1', responseId: 'r1', score: 4, comment: "'quoted'" })
  const query = queryCalls[0]
  assert.match(query.sql, /account_turns/)
  assert.match(query.sql, /u.clerk_user_id=\$3 AND u.status='active'/)
  assert.deepEqual(query.values, ['c1', 'r1', 'user_alice', 4, "'quoted'"])
  queryRows = []
  await assert.rejects(repository.saveReview(actor, { conversationId: 'other', responseId: 'r1', score: 5, comment: '' }), e => e.status === 404)
})
test('regular user can submit through reviews, not old transcript API', async () => {
  process.env.FRONTEND_ORIGIN = 'https://site.example'
  queryRows = [{ responseId: 'r1', score: 4, comment: '' }]
  const response = await reviews.POST(req('/api/reviews', { method: 'POST', headers: { Origin: 'https://site.example' }, body: JSON.stringify({ conversationId: 'c1', responseId: 'r1', score: 4, comment: '' }) }))
  assert.equal(response.status, 200)
  assert.equal(feedback.POST, undefined)
})
test('cross-origin review rejected before auth/DB', async () => {
  const response = await reviews.POST(req('/api/reviews', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' }))
  assert.equal(response.status, 403); assert.equal(queryCalls.length, 0)
})
test('Clerk outage fails closed without leaking provider errors', async () => {
  failClerk = true
  const response = await feedback.GET(req('/api/feedback'))
  assert.equal(response.status, 503)
  assert(!JSON.stringify(await response.json()).includes('credential'))
  assert.equal(queryCalls.length, 0)
})
test('logout revokes only session, expires cookies and never deletes history', async () => {
  process.env.FRONTEND_ORIGIN = 'https://site.example'
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://site.example', Cookie: '__session=jwt; custom=value' } }))
  assert.equal(response.status, 200)
  assert.deepEqual(revoked, ['sess_1'])
  assert.equal(queryCalls.length, 0)
  const cookies = response.headers.getSetCookie()
  for (const [name, cookiePath] of [['xiaoan_analysis_intent', '/v1'], ['__session', '/'], ['xiaoan_guest', '/v1'], ['xiaoan_current', '/v1'], ['feedback_auth', '/feedback'], ['custom', '/']]) {
    assert(cookies.some(c => c.startsWith(name + '=;') && c.includes(`Path=${cookiePath};`) && c.includes('Max-Age=0')))
  }
  assert.match(response.headers.get('Clear-Site-Data'), /storage/)
})
test('late quick exit cleanup revokes the session without erasing the tab history guard', async () => {
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://site.example', 'X-Quick-Exit': '1' } }))
  assert.deepEqual(revoked, ['sess_1'])
  assert.equal(response.headers.get('Clear-Site-Data'), '"cookies", "cache"')
})
test('revoke-only logout step keeps Clerk cookies so clerk.signOut() can still run', async () => {
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://site.example', Cookie: '__session=jwt; __client_uat=1', 'X-Session-Clear': 'revoke-only' } }))
  assert.equal(response.status, 200)
  assert.deepEqual(revoked, ['sess_1'])
  assert.deepEqual(await response.json(), { cleared: false, revoked: true })
  assert.equal(response.headers.get('Clear-Site-Data'), null)
  assert.equal(response.headers.getSetCookie().length, 0)
  assert.equal(queryCalls.length, 0)
})
test('revoke-only logout step reports Clerk failure without clearing', async () => {
  failClerk = true
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://site.example', 'X-Session-Clear': 'revoke-only' } }))
  assert.equal(response.status, 503)
  assert.equal((await response.json()).revoked, false)
  assert.equal(response.headers.get('Clear-Site-Data'), null)
})
test('cross-origin revoke-only request is rejected', async () => {
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://evil.example', 'X-Session-Clear': 'revoke-only' } }))
  assert.equal(response.status, 403)
  assert.equal(revoked.length, 0)
})
test('logout still expires cookies on Clerk failure but does not claim success', async () => {
  failClerk = true
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://site.example' } }))
  assert.equal(response.status, 503)
  assert.equal((await response.json()).revoked, false)
  assert(response.headers.getSetCookie().length > 0)
  assert.equal(queryCalls.length, 0)
})
test('cross-origin logout is rejected and cannot clear credentials', async () => {
  const response = await clear.POST(req('/api/session/clear', { method: 'POST', headers: { Origin: 'https://evil.example' } }))
  assert.equal(response.status, 403)
  assert.equal(response.headers.getSetCookie().length, 0)
  assert.equal(revoked.length, 0)
})

test('optional actor permits absent sessions but denies revoked and partial sessions', async () => {
  assert.equal((await optionalActor()).userId, 'user_alice')
  authState = { userId: null, sessionId: null }
  assert.equal(await optionalActor(), null)
  authState = { userId: 'user_alice', sessionId: null }
  await assert.rejects(optionalActor(), e => e.status === 401)
  reset()
  liveSession.status = 'revoked'
  await assert.rejects(optionalActor(), e => e.status === 401)
})

test('admin feedback requires designated verified primary email even with admin metadata', async () => {
  user.publicMetadata.role = 'admin'
  for (const email of ['other@example.com', 'autumnpicnic@proton.me.attacker.example']) {
    user.emailAddresses[0].emailAddress = email
    assert.equal((await feedback.GET(req('/api/feedback'))).status, 403)
    assert.equal(queryCalls.length, 0)
  }
  user.emailAddresses[0].emailAddress = 'autumnpicnic@proton.me'
  user.emailAddresses[0].verification.status = 'unverified'
  await assert.rejects(requireActor(true), e => e.status === 403)
  user.emailAddresses[0].verification.status = 'verified'
  user.primaryEmailAddressId = 'other_email'
  await assert.rejects(requireActor(true), e => e.status === 403)
  user.primaryEmailAddressId = 'email_1'
  user.emailAddresses[0].emailAddress = 'AUTUMNPICNIC@PROTON.ME'
  assert.equal((await requireActor(true)).role, 'admin')
})

test('contact submissions are anonymous, parameterized and preserve the requested field names', async () => {
  authState = { userId: null, sessionId: null }
  queryRows = [{ id: 'contact-1' }]
  const response = await contact.POST(req('/api/contact', { method: 'POST', headers: { Origin: 'https://site.example' }, body: JSON.stringify({ message: "  用户的 '留言'  ", name: '  姓名  ', phone: '', wechat: '', email: '' }) }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { success: true, id: 'contact-1' })
  assert.match(queryCalls[0].sql, /"createdAt"/)
  assert.deepEqual(queryCalls[0].values.slice(1), ["用户的 '留言'", '姓名', null, null, null, null, null])
  assert(!queryCalls[0].sql.includes("用户的 '留言'"))
})

test('contact rejects invalid payloads and cross-origin writes before touching the database', async () => {
  for (const body of ['null', '{', '[]', JSON.stringify({ message: '' }), JSON.stringify({ message: 'x'.repeat(2001) }), JSON.stringify({ message: 'ok', phone: 123 }), JSON.stringify({ message: 'ok', email: 'x'.repeat(101) }), JSON.stringify({ message: 'ok', id: 'forged' })]) {
    assert.equal((await contact.POST(req('/api/contact', { method: 'POST', headers: { Origin: 'https://site.example' }, body }))).status, 400)
  }
  assert.equal((await contact.POST(req('/api/contact', { method: 'POST', headers: { Origin: 'https://other.example' }, body: '{}' }))).status, 403)
  assert.equal(queryCalls.length, 0)
})

test('contact reads require the designated verified primary admin; legacy secrets cannot bypass Clerk', async () => {
  authState = { userId: null, sessionId: null }
  assert.equal((await contact.GET(req('/api/contact?secret=xiao-an-admin'))).status, 401)
  reset()
  assert.equal((await contact.GET(req('/api/contact'))).status, 403)
  user.publicMetadata.role = 'admin'
  user.emailAddresses[0].emailAddress = 'other@example.com'
  assert.equal((await contact.GET(req('/api/contact'))).status, 403)
  user.emailAddresses[0].emailAddress = 'autumnpicnic@proton.me'
  user.emailAddresses[0].verification.status = 'unverified'
  assert.equal((await contact.GET(req('/api/contact'))).status, 403)
  user.emailAddresses[0].verification.status = 'verified'
  user.primaryEmailAddressId = 'other'
  assert.equal((await contact.GET(req('/api/contact'))).status, 403)
  assert.equal(queryCalls.length, 0)
})

test('contact reads paginate and commit an administrator access audit', async () => {
  user.publicMetadata.role = 'admin'
  queryRows = Array.from({ length: 51 }, (_, i) => ({ id: `contact-${i}`, createdAt: '2026-10-18T00:00:00Z', message: 'test', name: null, phone: null, wechat: null, email: null }))
  const response = await contact.GET(req('/api/contact?offset=50'))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.items.length, 50)
  assert.equal(data.nextOffset, 100)
  assert(queryCalls.some(q => q.sql.includes('LIMIT 51 OFFSET $1') && q.values[0] === 50))
  assert(queryCalls.some(q => q.sql.includes('INSERT INTO xiaoan_contact_admin_access') && q.values[0] === 'user_alice'))
  assert.equal(queryCalls.at(-1).sql, 'COMMIT')
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
})

test('contact Clerk outage fails closed before database reads', async () => {
  user.publicMetadata.role = 'admin'
  failClerk = true
  assert.equal((await contact.GET(req('/api/contact'))).status, 503)
  assert.equal(queryCalls.length, 0)
})

test('guest reviews require backend-verified ownership before database access', async () => {
  authState = { userId: null, sessionId: null }
  const payload = { conversationId: 'c1', responseId: 'r1', score: 5, comment: '游客建议' }
  const request = cookie => req('/v1/reviews', { method: 'POST', headers: { Origin: 'https://site.example', Cookie: cookie }, body: JSON.stringify(payload) })
  assert.equal((await reviews.POST(request(''))).status, 401)
  assert.equal(queryCalls.length, 0)
  guestStatus = 404
  assert.equal((await reviews.POST(request('xiaoan_guest=wrong'))).status, 404)
  assert.equal(queryCalls.length, 0)
  guestStatus = 200
  queryRows = [{ responseId: 'r1', score: 5, comment: '游客建议' }]
  assert.equal((await reviews.POST(request('xiaoan_guest=valid'))).status, 200)
  assert.equal(guestCalls.at(-1).init.headers.Cookie, 'xiaoan_guest=valid')
  assert.deepEqual(queryCalls[0].values, ['c1', 'r1', 'guest:c1', 5, '游客建议'])
  assert.match(queryCalls[0].sql, /c.user_id IS NULL/)
  assert(queryCalls[0].sql.includes('c.expires_at'))
})

test('guest reads fail closed on invalid credential, mismatched response and backend outage', async () => {
  authState = { userId: null, sessionId: null }
  const request = id => req('/v1/reviews?conversationId=' + id, { headers: { Cookie: 'xiaoan_guest=valid' } })
  guestStatus = 503
  assert.equal((await reviews.GET(request('c1'))).status, 503)
  assert.equal(queryCalls.length, 0)
  guestStatus = 200
  assert.equal((await reviews.GET(request('other'))).status, 503)
  assert.equal(queryCalls.length, 0)
  queryRows = [{ responseId: 'r1', score: 5, comment: '' }]
  assert.equal((await reviews.GET(request('c1'))).status, 200)
  assert.deepEqual(queryCalls[0].values, ['c1', 'guest:c1'])
})

test('all admin views include beta turns and apply historical eligibility rules', async () => {
  user.publicMetadata.role = 'admin'
  for (const query of ['', '?view=users', '?userId=user_alice', '?userId=', '?conversationId=c1&offset=50']) {
    queryCalls = []
    assert.equal((await feedback.GET(req(`/api/feedback${query}`))).status, 200)
    const sql = queryCalls[1].sql
    assert.match(sql, /r.completed_at>=1795536000/)
    assert.match(sql, /ac.clerk_user_id=u.clerk_user_id AND ac.granted=true/)
    assert.match(sql, /c.created_at>=extract\(epoch from ac.decided_at\)/)
    assert.match(sql, /accepted.consumed_at=granted.created_at AND accepted.granted/)
    assert.match(sql, /c.created_at>=extract\(epoch from accepted.created_at\)/)
    assert.match(sql, /withdrawn.action='withdraw' AND withdrawn.id>granted.id/)
    assert.match(sql, /NOT declined.granted/)
    assert.match(sql, /cc.conversation_id=c.id AND cc.granted=true AND ac.granted=true/)
    assert.match(sql, /c.user_id IS NULL OR u.clerk_user_id=cc.clerk_user_id/)
    assert.match(sql, /c.created_at<1795540356/)
    assert.match(sql, /FROM xiaoan_prelaunch_feedback h/)
  }
})

test('failure analysis includes beta failures and excludes unmasked question/reason', async () => {
  user.publicMetadata.role = 'admin'
  const response = await failures.GET(req('/api/feedback/failures'))
  assert.equal(response.status, 200)
  const sql = queryCalls[1].sql
  assert.match(sql, /ac.clerk_user_id=f.clerk_user_id AND ac.granted=true/)
  assert.match(sql, /cc.conversation_id=c.id AND cc.granted=true AND ac.granted=true/)
  assert.match(sql, /f.created_at>=ac.decided_at/)
  assert.match(sql, /f.created_at>=to_timestamp\(1795536000\)/)
  assert.match(sql, /f.created_at<to_timestamp\(1795540356\)/)
  assert.match(sql, /h.failure_id=f.id/)
  assert.doesNotMatch(sql, /f.question|f.reason|reason AS comment/)
})

test('historical detail and export counts are capped at captured turns', async () => {
  user.publicMetadata.role = 'admin'
  for (const query of ['', '?conversationId=old_guest']) {
    queryCalls = []
    assert.equal((await feedback.GET(req(`/api/feedback${query}`))).status, 200)
    const sql = queryCalls[1].sql
    assert.match(sql, /t.number<=h.max_turn_number/)
    assert.match(sql, /c.created_at<1795540356/)
  }
})

test('backfill freezes inventory, preserves personal consent and records prior expiry', () => {
  const sql = fs.readFileSync(path.resolve(__dirname, '../db/operations/restore_prelaunch_test_feedback.sql'), 'utf8')
  assert.match(sql, /NOT EXISTS\(SELECT 1 FROM xiaoan_prelaunch_backfill_run WHERE id=1\)/)
  assert.match(sql, /r.completed_at<1795540356/)
  assert.match(sql, /previous_guest_expires_at/)
  assert.match(sql, /previous_expires_at/)
  assert.doesNotMatch(sql, /(?:INSERT INTO|UPDATE) xiaoan_analysis_consent/)
  assert.doesNotMatch(sql, /(?:INSERT INTO|UPDATE) xiaoan_conversation_analysis_consent/)
})

test('analysis withdrawal requires an active session, same origin and exact body', async () => {
  const route = load('app/v1/analysis-consent/route.ts')
  const request = (body, origin = 'https://site.example') => req('/v1/analysis-consent', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  process.env.FRONTEND_ORIGIN = 'https://site.example'
  assert.equal((await route.POST(request({ action: 'withdraw' }, 'https://other.example'))).status, 403)
  assert.equal((await route.POST(request({ action: 'withdraw', userId: 'user_bob' }))).status, 400)
  liveSession.status = 'revoked'
  assert.equal((await route.POST(request({ action: 'withdraw' }))).status, 401)
  assert.equal((await route.GET()).status, 401)
  assert.equal(queryCalls.length, 0)

  liveSession.status = 'active'
  assert.deepEqual(await (await route.GET()).json(), { granted: false, decidedAt: null, version: null })
  queryCalls = []
  queryRows = [{ granted: false, decidedAt: '2026-11-26T00:00:00.000Z', version: '2026-11-24' }]
  const response = await route.POST(request({ action: 'withdraw' }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).granted, false)
  assert.equal(queryCalls[0].sql, 'BEGIN')
  assert.match(queryCalls[1].sql, /ON CONFLICT.*DO UPDATE SET granted=false/)
  assert.equal(queryCalls[1].values[0], 'user_alice')
  assert.match(queryCalls[2].sql, /UPDATE xiaoan_conversation_analysis_consent/)
  assert.match(queryCalls[3].sql, /'withdraw'/)
  assert.equal(queryCalls[4].sql, 'COMMIT')
})

test('data removal uses live Clerk identity or a hashed guest credential and rejects cross-site requests', async () => {
  const route = load('app/v1/me/data/[[...parts]]/route.ts')
  const detail = { params: Promise.resolve({ parts: ['failures', 'f1'] }) }
  const bulk = { params: Promise.resolve({ parts: ['failures'] }) }
  const request = (options = {}) => req('/v1/me/data/failures', { method: 'DELETE',
    headers: { Origin: 'https://site.example' }, ...options })
  assert.equal((await route.DELETE(request({ headers: { Origin: 'https://elsewhere.example' } }), detail)).status, 403)
  assert.equal((await route.DELETE(request(), bulk)).status, 422)
  assert.equal(queryCalls.length, 0)
  assert.equal((await route.DELETE(request(), detail)).status, 404)
  assert.match(queryCalls[0].sql, /DELETE FROM xiaoan_chat_failures WHERE clerk_user_id=\$1 AND id=\$2/)
  assert.deepEqual(queryCalls[0].values, ['user_alice', 'f1'])
  queryCalls = []
  authState = { userId: null, sessionId: null }
  assert.equal((await route.DELETE(request(), detail)).status, 404)
  assert.equal(queryCalls.length, 0)
  const token = 'a'.repeat(43)
  const guest = request({ headers: { Origin: 'https://site.example', Cookie: `xiaoan_guest=${token}` } })
  assert.equal((await route.DELETE(guest, detail)).status, 404)
  assert.match(queryCalls[0].sql, /clerk_user_id IS NULL AND guest_hash=\$1/)
  assert.equal(queryCalls[0].values[0], require('node:crypto').createHash('sha256').update(token).digest('hex'))
})

test('account deletion gateway validates origin and confirmation and forwards the authenticated DELETE body', async () => {
  const { proxyChatflow } = load('app/api/utils/proxy.ts')
  const request = (body, origin) => req('/v1/me', { method: 'DELETE', headers: { Origin: origin }, body: JSON.stringify(body) })
  assert.equal((await proxyChatflow(request({ confirmation: 'DELETE' }, 'https://wrong.example'))).status, 403)
  assert.equal((await proxyChatflow(request({ confirmation: 'DELETE', userId: 'user_other' }, 'https://site.example'))).status, 422)
  assert.equal(guestCalls.length, 0)
  guestStatus = 202
  assert.equal((await proxyChatflow(request({ confirmation: 'DELETE' }, 'https://site.example'))).status, 202)
  assert.equal(guestCalls[0].init.body, '{"confirmation":"DELETE"}')
  assert.equal(guestCalls[0].init.headers.get('authorization'), 'Bearer session-token')
})

test('deletion receipt is relayed after Clerk revocation and does not authorize other routes', async () => {
  const { proxyChatflow } = load('app/api/utils/proxy.ts')
  failClerk = true
  const headers = { Cookie: 'xiaoan_deletion_receipt=synthetic; xiaoan_guest=unrelated' }
  assert.equal((await proxyChatflow(req('/v1/me/deletion', { headers }))).status, 200)
  assert.equal(guestCalls[0].init.headers.get('cookie'), 'xiaoan_deletion_receipt=synthetic')
  assert.equal(guestCalls[0].init.headers.get('authorization'), null)
  authState = {}
  assert.equal((await proxyChatflow(req('/v1/me/privacy', { headers }))).status, 401)
})

test('internal cleanup validates a service signature bound to the exact account before touching SQL', async () => {
  const { POST } = load('app/api/internal/account-cleanup/route.ts')
  const previous = process.env.XIAOAN_ACCOUNT_CLEANUP_SECRET
  const secret = 'synthetic-account-cleanup-key-for-tests'
  process.env.XIAOAN_ACCOUNT_CLEANUP_SECRET = secret
  try {
    const signature = createHmac('sha256', secret).update('cleanup:user_alice').digest('hex')
    const request = (clerkUserId, header) => req('/api/internal/account-cleanup', {
      method: 'POST', body: JSON.stringify({ clerkUserId }), headers: { 'X-Xiaoan-Cleanup-Signature': header },
    })
    assert.equal((await POST(request('user_alice', 'bad'))).status, 401)
    assert.equal((await POST(request('user_bob', signature))).status, 401)
    assert.equal(queryCalls.length, 0)
    assert.equal((await POST(request('user_alice', signature))).status, 204)
    assert.deepEqual(queryCalls, [{ sql: 'SELECT public.xiaoan_cleanup_account($1)', values: ['user_alice'] }])
  }
  finally {
    if (previous === undefined) { delete process.env.XIAOAN_ACCOUNT_CLEANUP_SECRET }
    else { process.env.XIAOAN_ACCOUNT_CLEANUP_SECRET = previous }
  }
})

test('successful conversation deletion removes only failure rows scoped to its owner', async () => {
  const { proxyChatflow } = load('app/api/utils/proxy.ts')
  const request = () => req('/v1/conversations/current', { method: 'DELETE', headers: {
    Origin: 'https://site.example', Cookie: 'xiaoan_current=synthetic-chat',
  } })
  guestStatus = 404
  assert.equal((await proxyChatflow(request())).status, 404)
  assert.equal(queryCalls.length, 0)
  guestStatus = 204
  assert.equal((await proxyChatflow(request())).status, 204)
  assert.deepEqual(queryCalls[0].values, ['synthetic-chat', 'user_alice', null])
  assert.match(queryCalls[0].sql, /conversation_id = \$1 AND \(clerk_user_id = \$2/)
})

function exportRequest(body, origin = 'https://site.example') {
  return req('/api/feedback/export', { method: 'POST', headers: { Origin: origin }, body: typeof body === 'string' ? body : JSON.stringify(body) })
}
async function readNdjson(response) {
  return (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line))
}
function routeQueries(handler) {
  const original = db.query
  db.query = async (sql, values) => { queryCalls.push({ sql, values }); return { rows: handler(sql, values) ?? [] } }
  return () => { db.query = original }
}

test('export rejects non-admins, cross-origin requests and malformed scopes before touching the database', async () => {
  assert.equal((await feedbackExport.POST(exportRequest({ scope: 'all' }))).status, 403)
  user.publicMetadata.role = 'admin'
  assert.equal((await feedbackExport.POST(exportRequest({ scope: 'all' }, 'https://evil.example'))).status, 403)
  for (const body of ['{', [], {}, { scope: 'all', extra: 1 }, { scope: 'users', userIds: [] }, { scope: 'users', userIds: [''] },
    { scope: 'conversations', conversationIds: [null] }, { scope: 'conversations', conversationIds: ['a b'] },
    { scope: 'conversations', conversationIds: Array.from({ length: 5001 }, (_, i) => `c${i}`) }]) {
    assert.equal((await feedbackExport.POST(exportRequest(body))).status, 400, JSON.stringify(body).slice(0, 60))
  }
  assert.equal(queryCalls.length, 0)
})

test('export audits every listed conversation before streaming turns from a read-only snapshot', async () => {
  user.publicMetadata.role = 'admin'
  const conversations = [{ id: 'c1', userId: null, createdAt: 1, turnCount: 201, reviewCount: 0 }, { id: 'c2', userId: 'user_b', createdAt: 2, turnCount: 1, reviewCount: 1 }]
  const turn = (conversationId, number) => ({ conversationId, number, responseId: `${conversationId}-${number}`, debug: { output_guard: { passed: true } } })
  const batches = [Array.from({ length: 200 }, (_, i) => turn('c1', i + 1)), [turn('c1', 201), turn('c2', 1)]]
  const restore = routeQueries((sql) => {
    if (sql.includes('GROUP BY c.id')) { return conversations }
    if (sql.includes('FROM xiaoan_chat_failures f')) { return [{ id: 'f1' }] }
    if (sql.includes('ORDER BY t.conversation_id')) { return batches.shift() }
  })
  try {
    const response = await feedbackExport.POST(exportRequest({ scope: 'all' }))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('Content-Type'), /application\/x-ndjson/)
    const events = await readNdjson(response)
    assert.deepEqual(events[0], { type: 'conversations', items: conversations })
    assert.deepEqual(events[1], { type: 'failures', items: [{ id: 'f1' }] })
    assert.equal(events.filter(event => event.type === 'turn').length, 202)
    assert.deepEqual(events[2].debug, { output_guard: { status: 'allow' } })
    assert.deepEqual(events.at(-1), { type: 'end' })
  }
  finally { restore() }
  const sqls = queryCalls.map(q => q.sql)
  const audit = queryCalls.find(q => q.sql.includes('INSERT INTO xiaoan_admin_access'))
  assert.match(audit.sql, /'list_conversations'/)
  assert.match(audit.sql, /'read_conversation', id FROM unnest\(\$2::text\[\]\)/)
  assert.deepEqual(audit.values, ['user_alice', ['c1', 'c2']])
  assert(sqls.some(sql => sql.includes('INSERT INTO xiaoan_failure_admin_access')))
  const firstCommit = sqls.indexOf('COMMIT')
  const snapshot = sqls.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  assert(sqls.indexOf(audit.sql) < firstCommit && firstCommit < snapshot)
  const turnQueries = queryCalls.filter(q => q.sql.includes('ORDER BY t.conversation_id'))
  assert.equal(turnQueries.length, 2)
  assert.deepEqual(turnQueries[0].values, [['c1', 'c2'], '', -1])
  assert.deepEqual(turnQueries[1].values, [['c1', 'c2'], 'c1', 200])
  for (const { sql } of turnQueries) {
    assert.match(sql, /\(t\.conversation_id, t\.number\) > \(\$2::text, \$3::int\)/)
    assert.match(sql, /t\.conversation_id = ANY\(\$1::text\[\]\) AND c\.id = ANY\(\$1::text\[\]\)/)
    assert.match(sql, /ORDER BY t\.conversation_id, t\.number LIMIT 200/)
    assert.match(sql, /cc.conversation_id=c.id AND cc.granted=true AND ac.granted=true/)
    assert.match(sql, /t.number<=h.max_turn_number/)
    assert.match(sql, /r.completed_at>=1795536000/)
    assert.doesNotMatch(sql, /OFFSET \$|user_original|->'reasoning'/)
  }
  assert.equal(sqls.at(-1), 'COMMIT')
})

test('export walks large selections in conversation chunks', async () => {
  user.publicMetadata.role = 'admin'
  const ids = Array.from({ length: 250 }, (_, i) => `c${i}`)
  const restore = routeQueries((sql) => { if (sql.includes('GROUP BY c.id')) { return ids.map(id => ({ id, turnCount: 0 })) } })
  try { await readNdjson(await feedbackExport.POST(exportRequest({ scope: 'conversations', conversationIds: ids }))) }
  finally { restore() }
  const chunks = queryCalls.filter(q => q.sql.includes('ORDER BY t.conversation_id')).map(q => q.values)
  assert.deepEqual(chunks, [[ids.slice(0, 100), '', -1], [ids.slice(100, 200), '', -1], [ids.slice(200), '', -1]])
})

test('scoped exports filter users or conversations and skip failure records', async () => {
  user.publicMetadata.role = 'admin'
  for (const [body, filter, values] of [
    [{ scope: 'users', userIds: ['user_b', null, 'user_b'] }, 'AND (u.clerk_user_id = ANY($1::text[]) OR ($2::boolean AND u.clerk_user_id IS NULL))', [['user_b'], true]],
    [{ scope: 'users', userIds: ['user_b'] }, 'u.clerk_user_id = ANY($1::text[])', [['user_b'], false]],
    [{ scope: 'conversations', conversationIds: ['c1', 'c2'] }, 'AND c.id = ANY($1::text[])', [['c1', 'c2']]],
  ]) {
    queryCalls = []
    const events = await readNdjson(await feedbackExport.POST(exportRequest(body)))
    assert.deepEqual(events, [{ type: 'conversations', items: [] }, { type: 'end' }])
    const list = queryCalls[1]
    assert(list.sql.includes(filter))
    assert.match(list.sql, /u\.status='active'/)
    assert.deepEqual(list.values, values)
    assert(!queryCalls.some(q => q.sql.includes('xiaoan_chat_failures') || q.sql.includes('REPEATABLE READ')))
    assert.equal(queryCalls.at(-1).sql, 'COMMIT')
  }
})

test('export listing failures return an error status and mid-stream failures end with an error event', async () => {
  user.publicMetadata.role = 'admin'
  let restore = routeQueries((sql) => { if (sql.includes('GROUP BY c.id')) { throw new Error('db down') } })
  try { assert.equal((await feedbackExport.POST(exportRequest({ scope: 'all' }))).status, 503) }
  finally { restore() }
  assert.equal(queryCalls.at(-1).sql, 'ROLLBACK')
  assert(!queryCalls.some(q => q.sql.includes('INSERT INTO xiaoan_admin_access')))
  queryCalls = []
  restore = routeQueries((sql) => {
    if (sql.includes('GROUP BY c.id')) { return [{ id: 'c1', turnCount: 1 }] }
    if (sql.includes('ORDER BY t.conversation_id')) { throw new Error('statement timeout with secret text') }
  })
  try {
    const response = await feedbackExport.POST(exportRequest({ scope: 'conversations', conversationIds: ['c1'] }))
    assert.equal(response.status, 200)
    const events = await readNdjson(response)
    assert.deepEqual(events.at(-1), { type: 'error', message: '导出数据读取失败，请重试' })
    assert(!events.some(event => event.type === 'end'))
  }
  finally { restore() }
  assert.equal(queryCalls.at(-1).sql, 'ROLLBACK')
})
