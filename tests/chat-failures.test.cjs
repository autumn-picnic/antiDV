const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
// Generated before build from the backend (pnpm sync:fallback); tests follow whatever text is approved there.
const approved = require('../lib/chat/fixed-fallback.generated.json')

class ChatApiError extends Error {
  constructor(status, message, responseId, guard, code, fallback) {
    super(message)
    Object.assign(this, { status, responseId, guard, code, fallback })
  }
}

async function chatHarness({ createError, sendError, reportError, currentView, stop = false } = {}) {
  const states = []
  const effects = []
  const reports = []
  let stateIndex = 0
  let hook
  const react = {
    useState(initial) {
      const index = stateIndex++
      states[index] = initial
      return [initial, value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
    },
    useRef: current => ({ current }),
    useCallback: fn => fn,
    useLayoutEffect: callback => effects.push(callback),
    useEffect: callback => effects.push(callback),
  }
  const api = {
    ChatApiError,
    fetchConversations: async () => currentView ? [{ id: currentView.conversation_id }] : [],
    fetchConversationLatest: async () => currentView,
    fetchCurrentConversation: async () => currentView || null,
    createConversation: async () => {
      if (createError) { throw createError }
      return { conversation_id: 'c1' }
    },
    sendChatMessage: async (_id, _message, callbacks) => {
      if (createError) throw createError
      callbacks.onStart('r1', _id === '-1' ? 'c1' : undefined)
      if (stop) { hook.stop() }
      if (sendError) { throw sendError }
      return { response_id: 'r1', safety_level: 'normal' }
    },
    saveChatFailure: async report => {
      reports.push(report)
      if (reportError) { throw reportError }
    },
  }
  const filename = path.resolve(__dirname, '../hooks/use-chatflow.ts')
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod.require = name => {
    if (name === 'react') { return react }
    if (name === '../utils/conversation-title') {
      const titleModule = new Module(path.resolve(__dirname, '../utils/conversation-title.ts'), module)
      titleModule._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../utils/conversation-title.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, titleModule.id)
      return titleModule.exports
    }
    if (name === '../lib/chat/local-fallback') {
      const file = path.resolve(__dirname, '../lib/chat/local-fallback.ts')
      const fallbackModule = new Module(file, module)
      fallbackModule.filename = file
      fallbackModule.paths = Module._nodeModulePaths(path.dirname(file))
      fallbackModule._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
      return fallbackModule.exports
    }
    if (name === '../service') { return api }
    if (name === '../utils/stream-renderer') { return { createStreamRenderer: () => ({ push() {}, cancel() {}, finish: async () => {} }) } }
    if (name === '../lib/auth/guest-history') { return { readHistoryState: () => null, writeHistoryState() {} } }
    throw new Error(`Unexpected module: ${name}`)
  }
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
  hook = mod.exports.default({ authReady: true, signedIn: false, onCompleted() {} })
  for (const effect of effects) { effect() }
  await new Promise(resolve => setImmediate(resolve))
  return { hook, reports, chatList: () => states[3], failure: () => states.find(value => value && typeof value === 'object' && 'query' in value && 'message' in value) }
}

test('creation failure saves original input with no conversation or response', async () => {
  const harness = await chatHarness({ createError: new ChatApiError(503, '聊天服务不可用') })
  await harness.hook.send(' 原始失败输入 ')
  assert.equal(harness.reports.length, 1)
  const report = harness.reports[0]
  assert.equal(report.question, ' 原始失败输入 ')
  assert.equal(report.conversationId, null)
  assert.equal(report.responseId, null)
  assert.equal(report.stage, 'create_conversation')
  assert.match(report.reason, /聊天服务不可用.*503/)
})

test('generation failure records identifiers, safe backend code and guard summary', async () => {
  const harness = await chatHarness({ sendError: new ChatApiError(503, '回复未完成', 'r1', { status: 'block' }, 'service_unavailable') })
  await harness.hook.send('需要帮助')
  const report = harness.reports[0]
  assert.equal(report.conversationId, 'c1')
  assert.equal(report.responseId, 'r1')
  assert.equal(report.stage, 'generate_response')
  assert.equal(report.code, 'service_unavailable')
  assert.match(report.reason, /输出检查：block/)
  await harness.hook.send('需要帮助')
  assert.notEqual(harness.reports[1].id, report.id)
})

test('network failures save safe reason without exception secrets', async () => {
  const harness = await chatHarness({ createError: new Error('secret database URL') })
  await harness.hook.send('失败问题')
  assert.equal(harness.reports[0].status, 0)
  assert.equal(harness.reports[0].reason.includes('secret'), false)
})

test('success, local validation and intentional cancellation do not create failure reports', async () => {
  const success = await chatHarness()
  await success.hook.send('成功问题')
  await success.hook.send(' ')
  assert.equal(success.reports.length, 0)
  const cancelled = await chatHarness({ stop: true, sendError: new ChatApiError(0, '连接已中断') })
  await cancelled.hook.send('主动停止')
  assert.equal(cancelled.reports.length, 0)
})

test('report persistence failure is visible while preserving the original retry input', async () => {
  const harness = await chatHarness({ createError: new ChatApiError(503, '服务不可用'), reportError: new Error('DB offline') })
  await harness.hook.send('保留输入')
  await new Promise(resolve => setImmediate(resolve))
  assert.match(harness.failure().message, /失败记录暂未保存/)
  assert.equal(harness.failure().query, '保留输入')
})

test('confirmed service fallback unlocks next input while preserving failed query', async () => {
  const fallback = { kind: 'fixed_support', version: 'approved-test', message: '暂时无法完成回复', details: '完整固定支持文案', can_continue: true, resource_url: 'https://xiaoan.app/resources' }
  const error = new ChatApiError(503, '固定支持', 'r1', undefined, 'upstream_content_filtered', fallback)
  const harness = await chatHarness({ sendError: error })
  await harness.hook.send('原问题')
  assert.equal(harness.failure().needsRecovery, false)
  assert.equal(harness.failure().query, '原问题')
  assert.deepEqual(harness.chatList().map(item => [item.isAnswer, item.content]), [[false, '原问题'], [true, '完整固定支持文案']])
  assert.deepEqual(harness.chatList()[1].fallback, fallback)
  await harness.hook.send('我现在只需要了解支持渠道')
  assert.equal(harness.reports.length, 2)
})

test('page load starts empty; selecting history restores original user bubble and fixed support', async () => {
  const fallback = { kind: 'fixed_support', version: 'approved-test', message: '固定支持', can_continue: true, resource_url: 'https://xiaoan.app/resources' }
  const harness = await chatHarness({ currentView: { conversation_id: 'c1', turns: [
    { number: 1, response_id: 'r1', user: '原求助', assistant: '固定支持', status: 'failed', safety_level: null, fallback },
    { number: 2, response_id: 'r2', user: '下一段话', assistant: '正常回答', safety_level: 'normal' },
  ] } })
  assert.deepEqual(harness.chatList(), [])
  await harness.hook.selectConversation('c1')
  assert.deepEqual(harness.chatList().map(item => [item.isAnswer, item.content]), [
    [false, '原求助'], [true, '固定支持'], [false, '下一段话'], [true, '正常回答'],
  ])
  assert.deepEqual(harness.chatList()[1].fallback, fallback)
  assert.equal(harness.chatList()[3].fallback, undefined)
})

test('lost connection or unconfirmed fallback still requires record reconciliation', async () => {
  for (const error of [new ChatApiError(0, '连接中断', 'r1'), new ChatApiError(503, '存储结果不明', 'r1', undefined, 'storage_unavailable', { can_continue: false })]) {
    const harness = await chatHarness({ sendError: error })
    await harness.hook.send('原问题')
    assert.equal(harness.failure().needsRecovery, true)
    assert.equal(harness.chatList()[0].content, '原问题')
  }
})

test('failure without backend fallback keeps the user message and adds a local fixed reply', async () => {
  const harness = await chatHarness({ sendError: new ChatApiError(0, '连接中断，请先检查会话记录', 'r1') })
  await harness.hook.send('原问题')
  const list = harness.chatList()
  assert.deepEqual(list.map(item => [item.isAnswer, Boolean(item.localFailure)]), [[false, true], [true, true]])
  assert.equal(list[0].content, '原问题')
  assert.equal(list[0].delivery, undefined)
  assert.equal(list[1].fallback.version, approved.version)
  assert.equal(list[1].fallback.variant, 'neutral')
  assert.equal(list[1].content, approved.message)
  assert.equal(list[1].feedbackDisabled, true)
  assert.equal(harness.failure().fallback, undefined)
})

test('creation failure marks the kept message as not delivered', async () => {
  const harness = await chatHarness({ createError: new ChatApiError(503, '聊天服务不可用') })
  await harness.hook.send('还没送达')
  const list = harness.chatList()
  assert.equal(list[0].content, '还没送达')
  assert.equal(list[0].delivery, 'unsent')
  assert.equal(list[1].fallback.version, approved.version)
})

test('too-long input stays visible with a fixed reply and is never sent', async () => {
  const harness = await chatHarness()
  const long = '长'.repeat(4001)
  await harness.hook.send(long)
  const list = harness.chatList()
  assert.equal(list.length, 2)
  assert.equal(list[0].content, long)
  assert.equal(list[0].delivery, 'unsent')
  assert.equal(list[1].fallback.version, approved.version)
  assert.equal(harness.reports.length, 0)
})

test('saved failure cannot be sent again by the retry action', async () => {
  const fallback = { kind: 'fixed_support', version: 'approved-test', message: '固定支持', can_continue: true, resource_url: 'https://xiaoan.app/resources' }
  const harness = await chatHarness({ sendError: new ChatApiError(503, '固定支持', 'r1', undefined, 'upstream_content_filtered', fallback) })
  await harness.hook.send('原问题')
  assert.equal(harness.failure().retry, undefined)
  harness.hook.retry()
  assert.equal(harness.reports.length, 1)
  assert.deepEqual(harness.chatList().map(item => item.content), ['原问题', '固定支持'])
})
