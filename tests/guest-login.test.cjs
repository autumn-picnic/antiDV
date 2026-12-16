const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

// Run the actual hooks with deterministic state/effects and mocked network/storage.
let rendering
const react = {
  useState(initial) {
    const runner = rendering
    const index = runner.cursor++
    if (!(index in runner.cells)) runner.cells[index] = typeof initial === 'function' ? initial() : initial
    return [runner.cells[index], value => { runner.cells[index] = typeof value === 'function' ? value(runner.cells[index]) : value }]
  },
  useRef(initial) {
    const runner = rendering
    const index = runner.cursor++
    if (!(index in runner.cells)) runner.cells[index] = { current: initial }
    return runner.cells[index]
  },
  useEffect(effect, deps) {
    const runner = rendering
    const index = runner.cursor++
    const previous = runner.cells[index]
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      runner.effects.push(() => { previous?.cleanup?.(); runner.cells[index] = { deps, cleanup: effect() } })
    }
  },
}
react.useLayoutEffect = react.useEffect
react.useCallback = fn => fn
let failSend = false
const service = {
  ChatApiError: class extends Error {},
  fetchConversations: async () => [],
  fetchCurrentConversation: async () => null,
  fetchReviews: async () => { throw new Error('Guests must not fetch account reviews') },
  createConversation: async () => ({ conversation_id: 'c1' }),
  saveChatFailure: async () => {},
  sendChatMessage: async (_, __, callbacks) => {
    if (failSend) throw new Error('Interrupted response')
    callbacks.onStart?.('r1', _ === '-1' ? 'c1' : undefined)
    callbacks.onDelta('小安的回复')
    return { response_id: 'r1', safety_level: 'normal' }
  },
}
const cache = new Map()
function load(file) {
  const filename = path.resolve(__dirname, '..', file)
  if (cache.has(filename)) return cache.get(filename).exports
  const mod = new Module(filename, module)
  cache.set(filename, mod)
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const originalRequire = mod.require.bind(mod)
  mod.require = name => {
    if (name === 'react') return react
    if (name === '@/service' || name === '../service') return service
    if (name === '../utils/stream-renderer') return { createStreamRenderer: append => ({ push: append, finish: async () => {}, cancel() {} }) }
    if (name === '../utils/conversation-title') return load('utils/conversation-title.ts')
    if (name === '../lib/auth/guest-history') return load('lib/auth/guest-history.ts')
    if (name === '../lib/chat/local-fallback') {
      const file = path.resolve(__dirname, '../lib/chat/local-fallback.ts')
      const fallbackModule = new Module(file, module)
      fallbackModule.filename = file
      fallbackModule.paths = Module._nodeModulePaths(path.dirname(file))
      fallbackModule._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
      return fallbackModule.exports
    }
    if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`)
    return originalRequire(name)
  }
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
  return mod.exports
}
function hooks(render) {
  const runner = { cells: [], cursor: 0, effects: [], value: null }
  runner.render = () => {
    rendering = runner
    runner.cursor = 0
    runner.value = render()
    rendering = null
    while (runner.effects.length) runner.effects.shift()()
    return runner.value
  }
  runner.render()
  return runner
}
const { readGuestPrompt, shouldPromptGuest } = load('lib/auth/guest-prompt.ts')
const useGuestLoginPrompt = load('hooks/use-guest-login-prompt.ts').default
const useChatflow = load('hooks/use-chatflow.ts').default

test('prompt begins at six completed turns and stays optional for guests', () => {
  for (let count = 0; count < 6; count++) assert.equal(shouldPromptGuest({ completedTurns: count, dismissed: false }, false), false)
  assert.equal(shouldPromptGuest({ completedTurns: 6, dismissed: false }, false), true)
  assert.equal(shouldPromptGuest({ completedTurns: 6, dismissed: true }, false), false)
  assert.equal(shouldPromptGuest({ completedTurns: 6, dismissed: false }, true), false)
  for (const value of [null, 'broken', '{}', '{"completedTurns":-1,"dismissed":false}']) assert.deepEqual(readGuestPrompt(value), { completedTurns: 0, dismissed: false })
})

test('actual chat completion counts six rounds; interruption does not count; continue survives remount', async () => {
  const storage = new Map()
  globalThis.sessionStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }
  try {
    const prompt = hooks(() => useGuestLoginPrompt(false))
    const chat = hooks(() => useChatflow({ authReady: true, signedIn: false, onCompleted: () => prompt.value.completed() }))
    await new Promise(resolve => setImmediate(resolve))
    chat.render()
    for (let i = 0; i < 5; i++) {
      await chat.value.send('测试消息')
      chat.render(); prompt.render()
      assert.equal(prompt.value.visible, false)
    }
    failSend = true
    await chat.value.send('中断的消息')
    chat.render(); prompt.render()
    assert.equal(prompt.value.visible, false)
    failSend = false
    await chat.value.send('第六轮')
    chat.render(); prompt.render()
    assert.equal(prompt.value.visible, true)
    prompt.value.dismiss(); prompt.render()
    assert.equal(prompt.value.visible, false)
    await chat.value.send('第七轮仍可聊天')
    chat.render(); prompt.render()
    assert.equal(prompt.value.visible, false)
    const restored = hooks(() => useGuestLoginPrompt(false))
    assert.equal(restored.render().visible, false)
  }
  finally { delete globalThis.sessionStorage; failSend = false }
})

test('blocked browser storage still permits counting and continuing without registration', () => {
  globalThis.sessionStorage = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  try {
    const prompt = hooks(() => useGuestLoginPrompt(false))
    for (let i = 0; i < 6; i++) { prompt.value.completed(); prompt.render() }
    assert.equal(prompt.value.visible, true)
    prompt.value.dismiss(); prompt.render()
    assert.equal(prompt.value.visible, false)
  }
  finally { delete globalThis.sessionStorage }
})

test('account menu can open the prompt before six turns and after dismissal', () => {
  const prompt = hooks(() => useGuestLoginPrompt(false))
  assert.equal(prompt.render().visible, false)
  prompt.value.open(); prompt.render()
  assert.equal(prompt.value.visible, true)
  prompt.value.dismiss(); prompt.render()
  assert.equal(prompt.value.visible, false)
  prompt.value.open(); prompt.render()
  assert.equal(prompt.value.visible, true)
})

test('manual prompt is hidden when signed in', () => {
  let signedIn = false
  const prompt = hooks(() => useGuestLoginPrompt(signedIn))
  prompt.value.open(); prompt.render()
  assert.equal(prompt.value.visible, true)
  signedIn = true
  assert.equal(prompt.render().visible, false)
})


for (const original of ['old', null]) {
  test(`account return imports all history and restores ${original || 'the latest chat'}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const storage = new Map(original ? [['xiaoan_guest_history_guest', original]] : [])
    globalThis.sessionStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }
    globalThis.window = { location: { href: 'https://example.com/chat?guestHistory=import' }, history: { replaceState() {} } }
    const previous = { ...service }
    const calls = []
    Object.assign(service, {
      claimGuestHistory: async (_, user) => { calls.push(['claim', user]); return { claimed_count: 2, current_id: null } },
      fetchConversationPage: async (_, recent) => { calls.push(['list', recent]); return { items: [{ id: 'new', last_completed_at: 2 }, { id: 'old', last_completed_at: 1 }], next_offset: null } },
      fetchConversationLatest: async id => ({ conversation_id: id, turns: [{ user: id, assistant: 'answer' }] }),
    })
    try {
      const chat = hooks(() => useChatflow({ authReady: true, signedIn: true, authKey: 'user_test', historyReturn: 'import', onCompleted() {} }))
      await new Promise(resolve => setImmediate(resolve))
      chat.render()
      assert.deepEqual(calls, [['claim', 'user_test'], ['list', true]])
      assert.equal(chat.value.conversationId, original || 'new')
      assert.deepEqual(chat.value.conversationList.map(row => row.id), ['new', 'old'])
      assert.equal(chat.value.historyImport.count, 2)
      t.mock.timers.tick(2999)
      assert.equal(chat.render().historyImport.count, 2)
      t.mock.timers.tick(1)
      assert.equal(chat.render().historyImport, null)
      assert.equal(chat.value.conversationId, original || 'new')
    }
    finally {
      Object.assign(service, previous)
      delete service.claimGuestHistory
      delete service.fetchConversationLatest
      delete globalThis.sessionStorage
      delete globalThis.window
    }
  })
}

for (const mode of ['saved', 'unsaved', 'expired', 'switch']) {
  test(`history becomes interactive while pagination is pending (${mode})`, async () => {
    const previous = { ...service }
    const tick = () => new Promise(resolve => setImmediate(resolve))
    let releasePage
    const gate = new Promise(resolve => { releasePage = resolve })
    let account = 'first'
    const attempted = []
    globalThis.sessionStorage = { getItem: key => mode !== 'unsaved' && key.endsWith('selected:first') ? 'saved' : null, setItem() {}, removeItem() {} }
    service.fetchConversationPage = async offset => {
      const owner = account
      if ((mode === 'saved' && offset === 0) || offset === 1) await gate
      return { items: [{ id: `${owner}-${offset}`, last_completed_at: 1 }], next_offset: offset === 0 ? 1 : null }
    }
    service.fetchConversationLatest = async id => {
      attempted.push(id)
      if (mode === 'expired' && id === 'saved') throw Object.assign(new service.ChatApiError(), { status: 404 })
      return { conversation_id: id, turns: [{ user: id, assistant: 'answer' }] }
    }
    try {
      const chat = hooks(() => useChatflow({ authReady: true, signedIn: true, authKey: account, onCompleted() {} }))
      await tick()
      chat.render()
      assert.equal(chat.value.busy, false)
      assert.equal(chat.value.conversationId, ['expired', 'unsaved'].includes(mode) ? 'first-0' : 'saved')
      if (mode === 'expired') assert.deepEqual(attempted, ['saved', 'first-0'])
      if (mode === 'switch') { account = 'second'; chat.render(); await tick() }
      releasePage()
      await tick()
      chat.render()
      assert.deepEqual(chat.value.conversationList.map(row => row.id), [`${account}-0`])
      await chat.value.nextPage()
      chat.render()
      assert.deepEqual(chat.value.conversationList.map(row => row.id), [`${account}-0`, `${account}-1`])
      if (mode === 'switch') assert.equal(chat.value.conversationId, 'second-0')
    }
    finally {
      releasePage()
      delete service.fetchConversationPage
      delete service.fetchConversationLatest
      Object.assign(service, previous)
      delete globalThis.sessionStorage
    }
  })
}

test('empty import clears after 3s while loading and errors persist until resolved or dismissed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const previous = service.claimGuestHistory
  try {
    const chat = hooks(() => useChatflow({ authReady: true, signedIn: true, authKey: 'user_test', onCompleted() {} }))
    await new Promise(resolve => setImmediate(resolve))
    service.claimGuestHistory = async () => ({ claimed_count: 0 })
    await chat.value.retryHistoryImport(false)
    assert.equal(chat.render().historyImport.count, 0)
    t.mock.timers.tick(3000)
    assert.equal(chat.render().historyImport, null)

    await chat.value.retryHistoryImport(false)
    chat.render()
    service.claimGuestHistory = async () => { throw new Error('Offline') }
    const pending = chat.value.retryHistoryImport(false)
    chat.render()
    t.mock.timers.tick(4000)
    assert.equal(chat.render().historyImport.status, 'loading')
    await pending
    chat.render()
    t.mock.timers.tick(4000)
    assert.equal(chat.render().historyImport.status, 'error')
    chat.value.dismissHistoryImportError()
    assert.equal(chat.render().historyImport, null)
  }
  finally {
    if (previous) service.claimGuestHistory = previous
    else delete service.claimGuestHistory
  }
})
