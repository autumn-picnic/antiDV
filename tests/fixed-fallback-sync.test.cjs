const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { execFile } = require('node:child_process')

const script = path.resolve(__dirname, '../scripts/sync-fixed-fallback.mjs')
const run = (env, args = []) => new Promise(resolve => {
  execFile(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, ...env } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }))
})
function backend(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoan-backend-'))
  fs.mkdirSync(path.join(dir, 'tech/chatflow/poc'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'tech/chatflow/poc/fixed-fallback.json'), typeof config === 'string' ? config : JSON.stringify(config))
  return dir
}
const out = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoan-out-')), 'fallback.json')

test('copies only the reviewed fields from the backend file', async () => {
  const file = out()
  const result = await run({ XIAOAN_BACKEND_DIR: backend({ enabled: true, version: 'v-test', message: '已审文案', extra: 'ignored' }) }, ['--out', file])
  assert.equal(result.code, 0, result.stderr)
  const written = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual([written.enabled, written.version, written.message, written.extra], [true, 'v-test', '已审文案', undefined])
  assert.equal((await run({}, ['--check', '--out', file])).code, 0)
})

test('fails instead of writing when the backend file is missing or invalid', async () => {
  for (const config of ['{oops', { enabled: true, version: 'v', message: ' ' }, { enabled: 'yes', version: 'v', message: 'x' }, { enabled: true, message: 'x' }]) {
    const file = out()
    const result = await run({ XIAOAN_BACKEND_DIR: backend(config) }, ['--out', file])
    assert.notEqual(result.code, 0)
    assert.equal(fs.existsSync(file), false)
  }
  assert.notEqual((await run({}, ['--out', out()])).code, 0)
  assert.notEqual((await run({ XIAOAN_BACKEND_DIR: '/nonexistent' }, ['--out', out()])).code, 0)
})

test('build check fails when the generated file is absent', async () => {
  const result = await run({}, ['--check', '--out', out()])
  assert.notEqual(result.code, 0)
  assert.match(result.stderr, /sync:fallback/)
})

test('reads the file and commit through the GitHub API with the token', async () => {
  const config = { enabled: true, version: 'v-gh', message: '远端已审文案' }
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push([req.url, req.headers.authorization])
    res.setHeader('content-type', 'application/json')
    if (req.url.startsWith('/repos/o/r/contents/tech/chatflow/poc/fixed-fallback.json?ref=main')) {
      res.end(JSON.stringify({ sha: 'blob1', content: Buffer.from(JSON.stringify(config)).toString('base64') }))
    }
    else if (req.url === '/repos/o/r/commits/main') { res.end(JSON.stringify({ sha: 'commit1' })) }
    else { res.statusCode = 404; res.end('{}') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const file = out()
  const result = await run({ XIAOAN_BACKEND_TOKEN: 't0k', XIAOAN_BACKEND_REPO: 'o/r', XIAOAN_BACKEND_API: `http://127.0.0.1:${server.address().port}` }, ['--out', file])
  server.close()
  assert.equal(result.code, 0, result.stderr)
  const written = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(written.message, '远端已审文案')
  assert.deepEqual(written.source, { kind: 'github', repo: 'o/r', ref: 'main', commit: 'commit1', blob: 'blob1' })
  assert(seen.every(([, auth]) => auth === 'Bearer t0k'))
  assert.equal(result.stdout.includes('t0k'), false)
})
