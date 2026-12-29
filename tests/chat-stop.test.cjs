const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

// Exercise the real hook across renders, with controllable network and paint delays.
async function harness({ delayedCreate = false, delayedPaint = false, temporaryPolicy = { mode: 'ephemeral' }, turns = [], beforeStart = false, omitStart = 0 } = {}) {
  const slots = []; const effects = []; const requests = []; const renderers = []; const reports = []
  let cursor = 0; let first = true; let completed = 0
  const react = {
    useState(initial) {
      const index = cursor++
      if (first) { slots[index] = initial }
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
    useRef(initial) {
      const index = cursor++
      if (first) { slots[index] = { current: initial } }
      return slots[index]
    },
    useCallback: fn => fn,
    useLayoutEffect(callback) { if (first) { effects.push(callback) } },
    useEffect(callback) { if (first) { effects.push(callback) } },
  }
  const creation = deferred()
  const api = {
    ChatApiError: class extends Error {},
    fetchConversations: async () => [],
    fetchCurrentConversation: async () => null,
    fetchConversation: async id => ({ conversation_id: id, turns }),
    createConversation: async (signal, temporary) => temporary ? { conversation_id: 'temp', policy: temporaryPolicy } : delayedCreate ? creation.promise : { conversation_id: 'c1' },
    async sendChatMessage(id, message, callbacks, signal, debug, operation) {
      if (delayedCreate) { await creation.promise; if (signal.aborted) throw new Error("aborted") }
      const request = { ...deferred(), id, message, callbacks, signal, operation }
      requests.push(request)
      if (requests.length !== omitStart && (!beforeStart || requests.length > 1)) { callbacks.onStart(`r${requests.length}`, id === '-1' ? 'c1' : undefined) }
      return request.promise
    },
    saveChatFailure: async report => { reports.push(report) },
  }
  const filename = path.resolve(__dirname, '../hooks/use-chatflow.ts')
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.require = name => {
    if (name === 'react') { return react }
    if (name === '../utils/conversation-title') {
      const titleModule = new Module(path.resolve(__dirname, '../utils/conversation-title.ts'), module)
      titleModule._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../utils/conversation-title.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, titleModule.id)
      return titleModule.exports
    }
    if (name === '../lib/auth/guest-history') { return { readHistoryState: () => null, writeHistoryState() {} } }
    if (name === '../lib/chat/local-fallback') {
      const file = path.resolve(__dirname, '../lib/chat/local-fallback.ts')
      const fallbackModule = new Module(file, module)
      fallbackModule.filename = file
      fallbackModule.paths = Module._nodeModulePaths(path.dirname(file))
      fallbackModule._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
      return fallbackModule.exports
    }
    if (name === '../service') { return api }
    if (name === '../utils/stream-renderer') { return { createStreamRenderer(append) {
      const paint = deferred()
      const renderer = { cancelled: false, finishing: false,
        push: append,
        finish() { renderer.finishing = true; return delayedPaint ? paint.promise : Promise.resolve() },
        cancel() { renderer.cancelled = true; paint.resolve() },
      }
      renderers.push(renderer)
      return renderer
    } } }
    throw new Error(`Unexpected module: ${name}`)
  }
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename)
  function render(authKey) {
    cursor = 0
    const result = mod.exports.default({ authReady: true, signedIn: Boolean(authKey), authKey, onCompleted() { completed++ } })
    first = false
    return result
  }
  render()
  for (const effect of effects) { effect() }
  await tick()
  return { render, requests, renderers, reports, creation, ChatApiError: api.ChatApiError, completions: () => completed }
}

for (const beforeStart of [true, false]) {
  test(`explicit retry uses original route, text and key across stream interruption, beforeStart=${beforeStart}`, async () => {
    const h = await harness({ beforeStart })
    const message = ' 合成测试 '
    const sending = h.render().send(message)
    const first = h.requests[0]
    first.reject(new Error('offline'))
    await sending
    await h.render().recover()
    h.render('another-account').retry()
    assert.equal(h.requests.length, 1)
    h.render().retry()
    const retry = h.requests[1]
    assert.equal(retry.id, '-1')
    assert.equal(retry.message, message)
    assert.ok(first.operation.requestId)
    assert.equal(retry.operation.requestId, first.operation.requestId)
    retry.resolve({ response_id: 'r2' })
    await tick()
    assert.equal(h.render().conversationList.length, 1)
    assert.equal(h.render().chatList.length, 2)
    const again = h.render().send(message)
    assert.notEqual(h.requests[2].operation.requestId, first.operation.requestId)
    assert.equal(h.requests[2].id, 'c1')
    h.requests[2].resolve({ response_id: 'r3' })
    await again
  })
}

test('committed reply recovers from history without another generation', async () => {
  const h = await harness({ turns: [{ response_id: 'r1', user: '测试', assistant: '已保存' }] })
  const sending = h.render().send('测试')
  h.requests[0].reject(new Error('offline'))
  await sending
  await h.render().recover()
  h.render().retry()
  assert.equal(h.requests.length, 1)
  assert.equal(h.render().chatList.at(-1).content, '已保存')
  assert.equal(h.render().failure, null)
})

test('pending retry preserves the response ID and does not generate an extra failure report', async () => {
  const turns = []
  const h = await harness({ turns, omitStart: 2 })
  const sending = h.render().send('测试')
  h.requests[0].reject(new Error('offline'))
  await sending
  await h.render().recover()
  h.render().retry()
  h.requests[1].reject(Object.assign(new h.ChatApiError('请稍后刷新'), { status: 409, code: 'request_in_progress', conversationId: 'c1' }))
  await tick()
  assert.equal(h.reports.length, 1)
  assert.equal(h.render().chatList.length, 1)
  turns.push({ response_id: 'r1', user: '测试', assistant: '已保存' })
  await h.render().recover()
  assert.equal(h.render().failure, null)
  assert.equal(h.render().chatList.length, 2)
})

test('replay cannot duplicate an answer already loaded by history recovery', async () => {
  const turns = [{ response_id: 'r3', user: '测试', assistant: '已保存' }]
  const h = await harness({ turns, omitStart: 2 })
  const first = h.render().send('开始')
  h.requests[0].resolve({ response_id: 'r1' })
  await first
  const second = h.render().send('测试')
  h.requests[1].reject(new Error('offline'))
  await second
  await h.render().recover()
  h.render().retry()
  h.requests[2].resolve({ response_id: 'r3' })
  await tick()
  assert.equal(h.render().chatList.length, 2)
  assert.equal(h.render().chatList.at(-1).content, '已保存')
  assert.equal(h.completions(), 1)
})

test('terminal conflicts never offer a generation retry', async () => {
  for (const code of ['request_failed', 'request_expired', 'request_mismatch', 'guest_session_required']) {
    const h = await harness({ beforeStart: true })
    const sending = h.render().send('测试')
    h.requests[0].reject(Object.assign(new h.ChatApiError('冲突'), { status: 409, code, conversationId: 'c1' }))
    await sending
    await h.render().recover()
    h.render().retry()
    assert.equal(h.requests.length, 1)
    assert.equal(h.reports.length, 0)
  }
})

for (const settlement of ['resolve', 'reject']) {
  test(`stop unlocks immediately; late ${settlement} cannot overwrite or unlock the next send`, async () => {
    const h = await harness()
    const oldSend = h.render().send('原问题')
    await tick()
    h.requests[0].callbacks.onDelta('未完成片段')
    h.render().stop()
    let state = h.render()
    assert.equal(state.busy, false)
    assert.equal(state.isResponding, false)
    assert.equal(state.failure, null)
    assert.deepEqual(state.chatList, [])
    assert.equal(h.requests[0].signal.aborted, true)
    assert.equal(h.renderers[0].cancelled, true)

    const nextSend = state.send('修改后的问题')
    await tick()
    assert.equal(h.requests[1].id, 'c1')
    h.requests[1].callbacks.onDelta('新回答')
    h.requests[0].callbacks.onDelta('迟到片段')
    if (settlement === 'resolve') { h.requests[0].resolve({ response_id: 'old', safety_level: 'immediate_danger' }) }
    else { h.requests[0].reject(new Error('aborted')) }
    await oldSend
    state = h.render()
    assert.equal(state.busy, true)
    assert.equal(state.isResponding, true)
    assert.equal(state.failure, null)
    assert.deepEqual(state.chatList.map(item => item.content), ['修改后的问题', '新回答'])
    assert.equal(h.renderers[1].cancelled, false)
    assert.equal(h.completions(), 0)
    const duplicate = state.send('不应重复发送')
    await duplicate
    assert.equal(h.requests.length, 2)
    h.requests[1].resolve({ response_id: 'new', safety_level: 'normal' })
    await nextSend
    assert.equal(h.render().busy, false)
    assert.equal(h.render().chatList[1].id, 'new')
    assert.equal(h.completions(), 1)
    assert.equal(h.reports.length, 0)
  })
}

test('stop during conversation creation ignores late creation and allows a fresh send', async () => {
  const h = await harness({ delayedCreate: true })
  const pending = h.render().send('创建中停止')
  h.render().stop()
  h.creation.resolve({ conversation_id: 'late-conversation' })
  await pending
  assert.equal(h.render().conversationId, '-1')
  assert.equal(h.render().busy, false)
  assert.equal(h.render().failure, null)
  assert.equal(h.requests.length, 0)
  const next = h.render().send('重新提问')
  await tick()
  assert.equal(h.requests[0].message, '重新提问')
  h.requests[0].resolve({ response_id: 'new', safety_level: 'normal' })
  await next
})

test('stop during buffered text playback prevents completion and preserves committed history', async () => {
  const h = await harness()
  const first = h.render().send('已完成的问题')
  await tick()
  h.requests[0].callbacks.onDelta('已完成的回答')
  h.requests[0].resolve({ response_id: 'first', safety_level: 'normal' })
  await first
  const committed = h.render().chatList
  const next = h.render().send('待中止的问题')
  await tick()
  h.requests[1].callbacks.onDelta('不完整的回答')
  h.render().stop()
  h.requests[1].resolve({ response_id: 'second', safety_level: 'normal' })
  await next
  assert.deepEqual(h.render().chatList, committed)
  assert.equal(h.completions(), 1)

  const buffered = await harness({ delayedPaint: true })
  const send = buffered.render().send('文字播放中')
  await tick()
  buffered.requests[0].resolve({ response_id: 'r1', safety_level: 'normal' })
  await tick()
  assert.equal(buffered.renderers[0].finishing, true)
  buffered.render().stop()
  await send
  assert.equal(buffered.render().busy, false)
  assert.equal(buffered.render().failure, null)
  assert.deepEqual(buffered.render().chatList, [])
  assert.equal(buffered.completions(), 0)
})

function composerHarness() {
  const slots = []
  let cursor = 0; let first = true; let responding = false; let stops = 0
  const sent = []
  let transcript
  const speech = { active: false, phase: 'idle', seconds: 0, language: 'zh-CN', message: '', cancel() {}, setLanguage() {} }
  const react = {
    useState(initial) {
      const index = cursor++
      if (first) { slots[index] = initial }
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
    useRef(initial) {
      const index = cursor++
      if (first) { slots[index] = { current: initial } }
      return slots[index]
    },
    useCallback: fn => fn,
    useEffect() {},
    memo: component => component,
  }
  const filename = path.resolve(__dirname, '../app/components/chat/index.tsx')
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalRequire = mod.require.bind(mod)
  mod.require = name => {
    if (name === 'react') { return react }
    if (name === '../utils/conversation-title') {
      const titleModule = new Module(path.resolve(__dirname, '../utils/conversation-title.ts'), module)
      titleModule._compile(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../utils/conversation-title.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, titleModule.id)
      return titleModule.exports
    }
    if (name === '@/config/brand-assets') { return { brandAssets: { homeWelcome: '/brand/landing/welcome.svg' } } }
    if (name === 'react/jsx-runtime') { return originalRequire(name) }
    if (name === 'react-i18next') { return { useTranslation: () => ({ t: key => key }) } }
    if (name.endsWith('/toast')) { return { notify() {} } }
    if (name === '@/hooks/use-speech-input') { return callback => { transcript = callback; return speech } }
    return () => null
  }
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, filename)
  function find(node, label) {
    if (!node || typeof node !== 'object') { return undefined }
    if (node.props?.['aria-label'] === label) { return node }
    const children = [node.props?.children].flat(Infinity)
    for (const child of children) {
      const match = find(child, label)
      if (match) { return match }
    }
  }
  function findByTag(node, tag) {
    if (!node || typeof node !== 'object') return undefined
    if (node.type === tag) return node
    for (const child of [node.props?.children].flat(Infinity)) {
      const match = findByTag(child, tag)
      if (match) return match
    }
  }
  function render() {
    cursor = 0
    const tree = mod.exports.default({ chatList: [], isResponding: responding, disabled: responding,
      onSend: message => { sent.push(message); responding = true },
      onStop: () => { stops++; responding = false },
    })
    first = false
    return {
      input: find(tree, '和小安说说话').props,
      mic: find(tree, speech.phase === 'recording' ? '松开转写' : '按住说话，松开转写')?.props || find(tree, '按住说话，松开转写')?.props,
      mode: findByTag(tree, 'select')?.props,
      permission: findByTag(tree, 'dialog').props,
      button: find(tree, responding ? '停止回复' : '发送消息').props,
    }
  }
  return { render, sent, stops: () => stops, speech, transcribe: text => transcript(text) }
}

test('released voice transcript appends to the latest draft and requires explicit confirmation', () => {
  const h = composerHarness()
  h.render().input.onChange({ target: { value: '刚刚打的字' } })
  h.transcribe('我想找人帮忙。')
  assert.equal(h.render().input.value, '刚刚打的字\n我想找人帮忙。')
  assert.deepEqual(h.sent, [])
  h.render().input.onChange({ target: { value: '用户核对修改后的文字' } })
  assert.deepEqual(h.sent, [])
  h.render().button.onClick()
  assert.deepEqual(h.sent, ['用户核对修改后的文字'])
})

test('recording and transcription block both button and keyboard send', () => {
  const h = composerHarness()
  h.render().input.onChange({ target: { value: '保留这份草稿' } })
  h.speech.active = true
  const view = h.render()
  assert.equal(view.button.disabled, true)
  view.input.onKeyDown({ key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false }, preventDefault() {} })
  assert.deepEqual(h.sent, [])
  assert.equal(h.render().input.value, '保留这份草稿')
})

for (const draft of ['', '提前输入的新问题']) {
  test(`composer restores original input or preserves a new draft after stopping: ${draft || 'empty'}`, () => {
    const h = composerHarness()
    h.render().input.onChange({ target: { value: '原来的问题' } })
    h.render().button.onClick()
    assert.deepEqual(h.sent, ['原来的问题'])
    assert.equal(h.render().input.value, '')
    if (draft) { h.render().input.onChange({ target: { value: draft } }) }
    h.render().button.onClick()
    const state = h.render()
    assert.equal(h.stops(), 1)
    assert.equal(state.input.value, draft || '原来的问题')
    assert.equal(state.button.disabled, false)
    state.input.onChange({ target: { value: '修改后重新发送' } })
    const ready = h.render()
    ready.input.onKeyDown({ key: 'Enter', shiftKey: false, nativeEvent: { isComposing: false }, preventDefault() {} })
    assert.deepEqual(h.sent, ['原来的问题', '修改后重新发送'])
  })
}

test('hold recording prepares permission separately; pointer release transcribes without sending', () => {
  const h = composerHarness()
  const calls = []; let finishes = 0
  h.speech.start = (...args) => { calls.push(args) }; h.speech.finish = () => { finishes++ }
  const press = () => h.render().mic.onPointerDown({ button: 0, isPrimary: true, pointerId: 1, preventDefault() {}, currentTarget: { setPointerCapture() {} } })
  press()
  assert.equal(calls.length, 0)
  const actions = [h.render().permission.children].flat(Infinity).find(node => node?.props?.className === 'speech-permission-actions')
  actions.props.children[1].props.onClick()
  assert.deepEqual(calls, [[true, 'hold']])
  press(); h.render().mic.onPointerUp()
  assert.deepEqual(calls[1], [false, 'hold'])
  assert.equal(finishes, 1)
  assert.equal(h.render().mode, undefined)
  assert.deepEqual(h.sent, [])
})

test('keyboard hold release finishes, pointer cancellation cancels', () => {
  const h = composerHarness()
  let finishes = 0; let cancels = 0
  h.speech.finish = () => { finishes++ }; h.speech.cancel = () => { cancels++ }
  h.render().mic.onKeyDown({ key: ' ', repeat: false, preventDefault() {} })
  h.render().mic.onKeyUp({ key: ' ', preventDefault() {} })
  h.render().mic.onPointerCancel()
  assert.equal(finishes, 1); assert.equal(cancels, 1); assert.deepEqual(h.sent, [])
})

test('operation notifications distinguish completion, cancellation and late settlement', async () => {
  const h = await harness()
  const first = h.render().send('问题')
  await tick()
  assert.equal(h.render().operation.kind, 'sending')
  h.requests[0].callbacks.onDelta('部分内容')
  h.render().stop()
  assert.equal(h.render().operation.kind, 'stopped')
  assert.equal(h.render().operation.content, '部分内容')
  h.requests[0].resolve({ response_id: 'late' }); await first
  assert.equal(h.render().operation.kind, 'stopped')
  const second = h.render().send('重试')
  await tick()
  h.requests[1].callbacks.onDelta('最终回答')
  h.requests[1].resolve({ response_id: 'done' }); await second
  assert.equal(h.render().operation.kind, 'completed')
  assert.equal(h.render().operation.content, '最终回答')
})

test('temporary chat starts separately from an existing chat and stays out of the history list', async () => {
  const h = await harness()
  assert.equal(await h.render().prepareConversation(), 'c1')
  assert.equal(await h.render().prepareConversation(true), 'temp')
  assert.equal(h.render().conversationId, 'temp')
  assert.deepEqual(h.render().conversationList.map(item => item.id), ['c1'])
  assert.equal(await h.render().selectConversation('-1'), true)
  assert.equal(h.render().conversationId, '-1')
})

test('keep the current chat if temporary mode is not confirmed', async () => {
  for (const temporaryPolicy of [null, { mode: 'rolling' }]) {
    const h = await harness({ temporaryPolicy })
    assert.equal(await h.render().prepareConversation(), 'c1')
    assert.equal(await h.render().prepareConversation(true), null)
    assert.equal(h.render().conversationId, 'c1')
    assert.match(h.render().failure.message, /无法开启临时对话/)
  }
})
