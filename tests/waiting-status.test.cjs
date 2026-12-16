const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

const filename = path.resolve(__dirname, '../app/components/chat/waiting-status/index.tsx')
const mod = new Module(filename, module)
mod.filename = filename
mod.paths = Module._nodeModulePaths(path.dirname(filename))
const originalRequire = mod.require.bind(mod)
mod.require = name => name.endsWith('style.module.css')
  ? { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) }
  : originalRequire(name)
mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename)
const WaitingStatus = mod.exports.default
const render = waiting => renderToStaticMarkup(React.createElement(WaitingStatus, { waiting: { startedAt: Date.now(), received: true, activity: 0, ...waiting } }))

test('redaction notice shows the exact backend count', () => {
  assert.match(render({ stage: 'protect', redactedCount: 3 }), /已隐去 3 处个人信息/)
})

test('redaction notice is hidden when nothing was redacted or the count is unknown', () => {
  assert(!render({ stage: 'protect', redactedCount: 0 }).includes('已隐去'))
  assert(!render({ stage: 'protect' }).includes('已隐去'))
})

test('stop shortcut appears only after a long wait', () => {
  const props = { onStop() {} }
  const fresh = renderToStaticMarkup(React.createElement(WaitingStatus, { ...props, waiting: { startedAt: Date.now(), received: true, activity: 0 } }))
  const stale = renderToStaticMarkup(React.createElement(WaitingStatus, { ...props, waiting: { startedAt: Date.now() - 26000, received: true, activity: 0 } }))
  assert(!fresh.includes('停止回复'))
  assert(stale.includes('停止回复'))
})
