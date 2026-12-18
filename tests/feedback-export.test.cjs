const { test, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const XLSX = require('xlsx')
const filename = path.resolve(__dirname, '../app/components/feedback/export.ts')
const mod = new Module(filename, module)
mod.filename = filename
mod.paths = Module._nodeModulePaths(path.dirname(filename))
const originalRequire = mod.require.bind(mod)
let workbook, downloadName
mod.require = name => name === 'xlsx' ? { ...XLSX, writeFile: (book, name) => { workbook = book; downloadName = name } } : originalRequire(name)
mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const { collectFeedbackExport, collectSelectedFeedbackExport, collectSelectedUserFeedbackExport, downloadFeedbackWorkbook, feedbackChatFilename, loadExportPage, streamFeedbackExport } = mod.exports
const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch; workbook = null; downloadName = null })
const signal = () => new AbortController().signal

test('chat download filenames describe the selected users and conversations', async () => {
  const owner = { userId: 'user_1', displayName: 'fenbi2027', conversationCount: 3 }
  const guest = { userId: null, displayName: null, conversationCount: 1 }
  const conversation = (id, account = owner) => ({ id, userId: account.userId, owner: account, turnCount: 0, reviewCount: 0 })
  const first = conversation('first-id')
  const second = conversation('second-id')
  const date = new Date('2026-12-02T16:30:00Z')
  assert.equal(feedbackChatFilename({ users: [owner] }, date), '小安_聊天评价_fenbi2027.xlsx')
  assert.equal(feedbackChatFilename({ users: [guest] }, date), '小安_聊天评价_游客.xlsx')
  assert.equal(feedbackChatFilename({ users: [owner, guest] }, date), '小安_聊天评价_多用户_2026-12-03.xlsx')
  assert.equal(feedbackChatFilename({ conversations: [first] }, date), '小安_聊天评价_fenbi2027_first-id.xlsx')
  assert.equal(feedbackChatFilename({ conversations: [first, second] }, date), '小安_聊天评价_fenbi2027_first-id等.xlsx')
  assert.equal(feedbackChatFilename({ conversations: [first, second, conversation('third-id')] }, date), '小安_聊天评价_fenbi2027.xlsx')
  assert.equal(feedbackChatFilename({ conversations: [first, conversation('guest-id', guest)] }, date), '小安_聊天评价_多用户_2026-12-03.xlsx')
  const table = { name: '聊天评价', headers: ['会话ID'], widths: [38], rows: [] }
  await downloadFeedbackWorkbook([table], 'chat', signal(), { conversations: [first] })
  assert.equal(downloadName, '小安_聊天评价_fenbi2027_first-id.xlsx')
})

test('contact export loads every page, preserves field names and deduplicates IDs', async () => {
  const calls = []
  const a = { id: 'a', createdAt: '2026-10-21T00:00:00Z', message: '=1+1', name: null, phone: '00123', wechat: null, email: null }
  const tables = await collectFeedbackExport('contact', signal(), () => {}, async url => {
    calls.push(url)
    return url.endsWith('offset=0') ? { items: [a], nextOffset: 50 } : { items: [a, { ...a, id: 'b' }], nextOffset: null }
  })
  assert.deepEqual(calls, ['/api/contact?offset=0', '/api/contact?offset=50'])
  assert.deepEqual(tables[0].headers, ['id', 'createdAt', 'message', 'name', 'phone', 'wechat', 'email'])
  assert.equal(tables[0].rows.length, 2)
  await downloadFeedbackWorkbook(tables, 'contact', signal())
  const roundtrip = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
  const sheet = roundtrip.Sheets['在线留言']
  assert.equal(sheet.C2.v, '=1+1')
  assert.equal(sheet.C2.t, 's')
  assert.equal(sheet.C2.f, undefined)
  assert.equal(sheet.E2.v, '00123')
  assert(downloadName.endsWith('.xlsx'))
})

function streamOf(events, scopes = []) {
  return async function* (scope) {
    scopes.push(scope)
    for (const event of typeof events === 'function' ? events(scope) : events) {
      if (event instanceof Error) throw event
      yield event
    }
  }
}
const turnEvent = (conversationId, turn) => ({ type: 'turn', conversationId, ...turn })
const noPages = async () => { throw new Error('chat export must not use paged requests') }

test('chat export reads one stream, groups turns per conversation and keeps unreviewed answers blank', async () => {
  const scopes = []
  const turn = { number: 1, responseId: 'r1', question: '问题', answer: '回答', score: 5, comment: '建议', reviewedAt: '2026-10-21T00:00:00Z' }
  const progress = []
  const tables = await collectFeedbackExport('chat', signal(), message => progress.push(message), noPages, streamOf([
    { type: 'conversations', items: [{ id: 'c1', userId: null, createdAt: 0, turnCount: 2, reviewCount: 1 }, { id: 'c0', userId: 'u', createdAt: 0, turnCount: 1, reviewCount: 0 }] },
    { type: 'failures', items: [] },
    turnEvent('c0', { ...turn, responseId: 'r0' }),
    turnEvent('c1', turn),
    turnEvent('c1', { ...turn, responseId: 'r2', number: 2, score: null, comment: null, reviewedAt: null }),
    { type: 'end' },
  ], scopes))
  assert.deepEqual(scopes, [{ scope: 'all' }])
  assert.deepEqual(progress, ['正在读取会话列表…', '正在读取会话 1 / 2…', '正在读取会话 2 / 2…'])
  assert.equal(tables[0].rows[0].创建时间, '1970-01-01T00:00:00.000Z')
  assert.deepEqual(tables[1].rows.map(row => row.回答ID), ['r1', 'r2', 'r0'])
  assert.equal(tables[1].rows[1].评分, null)
  assert.equal(tables[1].rows[0].用户ID, '游客')
  assert.equal('conversationId' in tables[1].rows[0], false)
  await downloadFeedbackWorkbook(tables, 'chat', signal())
  assert.deepEqual(workbook.SheetNames, ['会话汇总', '聊天评价', '失败记录', 'Debug 明细'])
})

test('all chat download scopes export Debug by JSON key and preserve long field values', async () => {
  const conversation = { id: 'c1', userId: 'user_alice', turnCount: 3, reviewCount: 0 }
  const shortDebug = { timings: { total_ms: 120 }, route: null, output_guard: { delivery_kind: 'original', status: 'allow' } }
  const longDebug = {
    diagnostics: { stage: 'response', code: 'turn_timeout', request_id: 'req_123', elapsed_ms: 240, attempts: [{ text: '中'.repeat(20000) }, { text: '字'.repeat(20000) }] },
    output_guard: { delivery_kind: 'error', attempts: [{ verdict: 'block' }, { execution_status: 'unavailable' }] },
    safety: { level: 'normal' },
    route: { capsule_id: 'example' },
    memory: { details: '🙂'.repeat(20000) },
  }
  const first = { number: 1, responseId: 'r1', question: '问题', answer: '回答', score: null, comment: null, debug: shortDebug }
  const stream = streamOf(scope => [
    { type: 'conversations', items: [conversation] },
    ...(scope.scope === 'all' ? [{ type: 'failures', items: [] }] : []),
    turnEvent('c1', first), turnEvent('c1', { ...first, number: 2, responseId: 'r2', debug: null }),
    turnEvent('c1', { ...first, number: 3, responseId: 'r3', debug: longDebug }),
    { type: 'end' },
  ])
  const progress = () => {}
  for (const collect of [
    () => collectFeedbackExport('chat', signal(), progress, noPages, stream),
    () => collectSelectedFeedbackExport([conversation], signal(), progress, stream),
    () => collectSelectedUserFeedbackExport(['user_alice'], signal(), progress, stream),
  ]) {
    await downloadFeedbackWorkbook(await collect(), 'chat', signal())
    const roundtrip = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
    const sheet = roundtrip.Sheets['聊天评价'] ?? roundtrip.Sheets['1 - c1']
    const [shortRow, missingRow, longRow] = XLSX.utils.sheet_to_json(sheet, { defval: null })
    assert.equal(shortRow.交付结果, 'original')
    assert.equal(shortRow.异常阶段, null)
    assert.equal(shortRow.最终审核裁决, 'allow')
    assert.equal(missingRow.交付结果, null)
    assert.equal(longRow.交付结果, 'error')
    assert.equal(longRow.异常阶段, 'response')
    assert.equal(longRow.错误码或原因, 'turn_timeout')
    assert.equal(longRow.审核尝试次数, 2)
    assert.equal(longRow.最终审核裁决, null)
    assert.equal(longRow['Safety 等级'], 'normal')
    assert.equal(longRow['路由 Capsule'], 'example')
    assert.equal(longRow['总耗时（ms）'], 240)
    assert.equal(longRow['请求 ID'], 'req_123')
    assert.equal(longRow.回答ID, 'r3')
    const details = XLSX.utils.sheet_to_json(roundtrip.Sheets['Debug 明细'], { defval: null })
    assert.ok(details.every(row => row.会话ID === 'c1' && row.轮次 !== 2))
    const attemptRows = details.filter(row => row['JSON 路径'].startsWith('$.diagnostics.attempts['))
    assert.deepEqual(attemptRows.map(row => row['JSON 路径']), ['$.diagnostics.attempts[0]', '$.diagnostics.attempts[1]'])
    assert.deepEqual(attemptRows.map(row => JSON.parse(row.值)), longDebug.diagnostics.attempts)
    const fragments = details.filter(row => row['JSON 路径'] === '$.memory.details')
    assert.deepEqual(fragments.map(row => row.分段), [1, 2])
    assert.ok(fragments.every(row => row.回答ID === longRow.回答ID))
    assert.equal(JSON.parse(fragments.map(row => row.值).join('')), longDebug.memory.details)
  }
})

test('chat export includes all failed inputs even without any completed conversation', async () => {
  const failure = { id: 'f1', conversationId: null, responseId: null, userId: null, question: '=failed input', stage: 'create_conversation', status: 503, code: null, comment: 'HTTP 503', createdAt: '2026-10-26T00:00:00Z' }
  const tables = await collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([
    { type: 'conversations', items: [] },
    { type: 'failures', items: [failure, failure, { ...failure, id: 'f2', conversationId: 'c1', stage: 'generate_response', status: 0, comment: '连接超时' }] },
    { type: 'end' },
  ]))
  assert.equal(tables[2].rows.length, 2)
  assert.equal(tables[2].rows[0].会话ID, null)
  assert.equal(tables[2].rows[1]['评价（失败原因）'], '连接超时')
  await downloadFeedbackWorkbook(tables, 'chat', signal())
  const roundtrip = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
  assert.equal(roundtrip.Sheets['失败记录'].E2.t, 's')
  assert.equal(roundtrip.Sheets['失败记录'].E2.v, '=failed input')
  assert.equal(roundtrip.Sheets['失败记录'].E2.f, undefined)
})

test('selected export requests only checked conversations and writes one sheet per conversation in selection order', async () => {
  const scopes = []
  const conversations = [
    { id: 'c1', userId: 'user_alice', turnCount: 2, reviewCount: 0 },
    { id: 'c2', userId: null, turnCount: 0, reviewCount: 0 },
  ]
  const turn = { number: 1, responseId: 'r1', question: '=question', answer: '回答', score: null, comment: null }
  const tables = await collectSelectedFeedbackExport(conversations, signal(), () => {}, streamOf([
    { type: 'conversations', items: [conversations[0]] },
    turnEvent('c1', turn), turnEvent('c1', { ...turn, number: 2, responseId: 'r2' }),
    { type: 'end' },
  ], scopes))
  assert.deepEqual(scopes, [{ scope: 'conversations', conversationIds: ['c1', 'c2'] }])
  await downloadFeedbackWorkbook(tables, 'chat', signal())
  const roundtrip = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
  assert.deepEqual(roundtrip.SheetNames, ['1 - c1', '2 - c2', 'Debug 明细'])
  assert.equal(roundtrip.Sheets['1 - c1'].D3.v, 2)
  assert.equal(roundtrip.Sheets['1 - c1'].E3.t, 's')
  assert.equal(roundtrip.Sheets['2 - c2'].B2.v, '游客')
})

test('selected users keep user order and guests map to the null user', async () => {
  const scopes = []
  const items = [
    { id: 'g1', userId: null, turnCount: 0, reviewCount: 0 },
    { id: 'a1', userId: 'user_alice', turnCount: 0, reviewCount: 0 },
    { id: 'b1', userId: 'user_bob', turnCount: 0, reviewCount: 0 },
  ]
  const tables = await collectSelectedUserFeedbackExport(['user_bob', null], signal(), () => {}, streamOf([{ type: 'conversations', items }, { type: 'end' }], scopes))
  assert.deepEqual(scopes, [{ scope: 'users', userIds: ['user_bob', null] }])
  assert.deepEqual(tables.map(table => table.name), ['1 - b1', '2 - g1', 'Debug 明细'])
  await assert.rejects(collectSelectedUserFeedbackExport(['user_carol'], signal(), () => {}, streamOf([{ type: 'conversations', items }, { type: 'end' }])), /没有可导出的会话/)
})

test('server errors, missing failure records, truncated streams and changed records stop export without a file', async () => {
  const listing = { type: 'conversations', items: [] }
  await assert.rejects(collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([listing, { type: 'error', message: '导出数据读取失败，请重试' }])), /导出数据读取失败/)
  await assert.rejects(collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([listing, { type: 'end' }])), /失败记录读取失败/)
  await assert.rejects(collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([listing, { type: 'failures', items: [] }])), /中断/)
  await assert.rejects(collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([listing, new Error('网络断开')])), /网络断开/)
  await assert.rejects(collectFeedbackExport('chat', signal(), () => {}, noPages, streamOf([
    { type: 'conversations', items: [{ id: 'c1', turnCount: 1 }] }, { type: 'failures', items: [] }, { type: 'end' },
  ])), /发生变化/)
  await assert.rejects(collectSelectedFeedbackExport([{ id: 'c1', turnCount: 1 }], signal(), () => {}, streamOf([listing, { type: 'end' }])), /发生变化/)
  assert.equal(workbook, null)
})

test('invalid contact pagination and abort stop export without partial download', async () => {
  await assert.rejects(collectFeedbackExport('contact', signal(), () => {}, async () => ({ items: [], nextOffset: 0 })), /分页异常/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(collectFeedbackExport('contact', controller.signal, () => {}, async () => { throw new Error('should not request') }), { name: 'AbortError' })
  await assert.rejects(collectFeedbackExport('chat', controller.signal, () => {}, noPages, () => { throw new Error('should not request') }), { name: 'AbortError' })
  assert.equal(workbook, null)
})

test('export stream posts the scope once and parses NDJSON split across chunks', async () => {
  const long = '字'.repeat(70000)
  const body = [
    { type: 'conversations', items: [{ id: 'c1', userId: null, turnCount: 1, reviewCount: 0 }] },
    { type: 'turn', conversationId: 'c1', number: 1, responseId: 'r1', question: long, answer: '回答', score: null, comment: null },
    { type: 'end' },
  ].map(event => JSON.stringify(event)).join('\n') + '\n'
  const bytes = new TextEncoder().encode(body)
  let request
  globalThis.fetch = async (url, init) => {
    request = { url, init }
    return new Response(new ReadableStream({
      start(controller) {
        // Split inside multibyte characters and across line boundaries.
        for (let i = 0; i < bytes.length; i += 4097) controller.enqueue(bytes.slice(i, i + 4097))
        controller.close()
      },
    }), { status: 200 })
  }
  const events = []
  for await (const event of streamFeedbackExport({ scope: 'conversations', conversationIds: ['c1'] }, signal())) events.push(event)
  assert.equal(request.url, '/api/feedback/export')
  assert.equal(request.init.method, 'POST')
  assert.equal(request.init.credentials, 'include')
  assert.equal(request.init.cache, 'no-store')
  assert.deepEqual(JSON.parse(request.init.body), { scope: 'conversations', conversationIds: ['c1'] })
  assert.deepEqual(events.map(event => event.type), ['conversations', 'turn', 'end'])
  assert.equal(events[1].question, long)
  globalThis.fetch = async () => new Response('{"type":"bogus"}\n', { status: 200 })
  await assert.rejects((async () => { for await (const event of streamFeedbackExport({ scope: 'all' }, signal())) { void event } })(), /格式无效/)
})

test('permission denial and failed pages do not produce files', async () => {
  for (const status of [401, 403, 503]) {
    globalThis.fetch = async (_url, init) => { assert.equal(init.credentials, 'include'); assert.equal(init.cache, 'no-store'); return new Response(null, { status }) }
    await assert.rejects(loadExportPage('/api/contact?offset=0', signal()))
    await assert.rejects(collectFeedbackExport('chat', signal(), () => {}), status === 401 ? /登录已失效/ : status === 403 ? /无管理员权限/ : /读取失败/)
  }
  assert.equal(workbook, null)
})

test('empty exports retain headers and overlong text fails rather than truncating', async () => {
  const table = { name: '在线留言', headers: ['id', 'message'], widths: [38, 80], rows: [] }
  await downloadFeedbackWorkbook([table], 'contact', signal())
  assert.equal(workbook.Sheets['在线留言'].A1.v, 'id')
  workbook = null
  await assert.rejects(downloadFeedbackWorkbook([{ ...table, rows: [{ id: 'a', message: '字'.repeat(32768) }] }], 'contact', signal()), /单格上限/)
  assert.equal(workbook, null)
})
