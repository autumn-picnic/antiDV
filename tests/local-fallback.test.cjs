const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const file = path.resolve(__dirname, '../lib/chat/local-fallback.ts')
function load(approved) {
  const mod = new Module(file, module)
  mod.filename = file
  mod.require = name => name === './fixed-fallback.generated.json' ? approved : require(name)
  mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file)
  return mod.exports.localFallback
}

test('uses the backend-approved version and message verbatim', () => {
  const fallback = load({ enabled: true, version: 'v-x', message: '后端已审文案' })()
  assert.deepEqual(fallback, { kind: 'fixed_support', version: 'v-x', message: '后端已审文案', resource_url: 'https://xiaoan.app/resources', variant: 'neutral', can_continue: true })
})

test('shows no fixed reply when the backend disabled the fallback', () => {
  assert.equal(load({ enabled: false, version: 'v-x', message: '后端已审文案' })(), undefined)
})
