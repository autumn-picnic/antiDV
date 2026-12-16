#!/usr/bin/env node
// 构建前从后端仓库读取已审固定支持文案（tech/chatflow/poc/fixed-fallback.json），
// 校验后写入 lib/chat/fixed-fallback.generated.json（不进 git）。前端不保存文案副本。
//
// 来源（二选一）：
//   XIAOAN_BACKEND_DIR=/path/to/xiaoan        读本地后端仓库（本地开发、测试）
//   XIAOAN_BACKEND_TOKEN=<只读 token>          经 GitHub API 读取（CI）
//     XIAOAN_BACKEND_REPO 默认 autumn-picnic/xiaoan，XIAOAN_BACKEND_REF 默认 main
//     XIAOAN_BACKEND_API 默认 https://api.github.com（仅测试时替换）
// 参数：--check 只检查生成文件是否存在且有效；--out <path> 改写输出路径（测试用）。
// 读取或校验失败时以非零状态退出，不回退到旧文案。
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_PATH = 'tech/chatflow/poc/fixed-fallback.json'
const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const OUT = outIndex >= 0 ? path.resolve(args[outIndex + 1]) : path.join(ROOT, 'lib/chat/fixed-fallback.generated.json')

function fail(message) {
  console.error(`[fixed-fallback] ${message}`)
  process.exit(1)
}

/** 只取前端需要的字段；结构不对就失败，宁可构建失败也不显示未审文案。 */
export function validate(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) { throw new Error('不是 JSON 对象') }
  if (typeof config.enabled !== 'boolean') { throw new Error('enabled 必须是布尔值') }
  if (typeof config.version !== 'string' || !config.version.trim()) { throw new Error('version 缺失') }
  if (typeof config.message !== 'string' || (config.enabled && !config.message.trim())) { throw new Error('message 缺失') }
  return { enabled: config.enabled, version: config.version, message: config.message }
}

async function fromDirectory(dir) {
  const file = path.join(path.resolve(dir), SOURCE_PATH)
  return { text: await readFile(file, 'utf8'), source: { kind: 'directory', path: file } }
}

async function fromGitHub(token) {
  const repo = process.env.XIAOAN_BACKEND_REPO || 'autumn-picnic/xiaoan'
  const ref = process.env.XIAOAN_BACKEND_REF || 'main'
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const base = `${process.env.XIAOAN_BACKEND_API || 'https://api.github.com'}/repos/${repo}`
  const file = await fetch(`${base}/contents/${SOURCE_PATH}?ref=${encodeURIComponent(ref)}`, { headers })
  if (!file.ok) { throw new Error(`GitHub 读取失败：HTTP ${file.status}`) }
  const body = await file.json()
  const commit = await fetch(`${base}/commits/${encodeURIComponent(ref)}`, { headers })
  const sha = commit.ok ? (await commit.json()).sha : undefined
  return { text: Buffer.from(body.content, 'base64').toString('utf8'), source: { kind: 'github', repo, ref, commit: sha, blob: body.sha } }
}

async function check() {
  let text
  try { text = await readFile(OUT, 'utf8') }
  catch { fail(`缺少 ${path.relative(ROOT, OUT)}。请先运行 pnpm sync:fallback（设置 XIAOAN_BACKEND_DIR 或 XIAOAN_BACKEND_TOKEN）。`) }
  try { validate(JSON.parse(text)) }
  catch (error) { fail(`${path.relative(ROOT, OUT)} 无效：${error.message}`) }
}

async function sync() {
  const dir = process.env.XIAOAN_BACKEND_DIR
  const token = process.env.XIAOAN_BACKEND_TOKEN
  if (!dir && !token) { fail('未设置 XIAOAN_BACKEND_DIR 或 XIAOAN_BACKEND_TOKEN，无法读取后端已审文案。') }
  let loaded
  try { loaded = dir ? await fromDirectory(dir) : await fromGitHub(token) }
  catch (error) { fail(`读取失败：${error.message}`) }
  let config
  try { config = validate(JSON.parse(loaded.text)) }
  catch (error) { fail(`后端文件无效：${error.message}`) }
  await mkdir(path.dirname(OUT), { recursive: true })
  await writeFile(OUT, `${JSON.stringify({ ...config, source: loaded.source }, null, 2)}\n`)
  console.log(`[fixed-fallback] ${config.version}（enabled=${config.enabled}）← ${loaded.source.kind === 'github' ? `${loaded.source.repo}@${loaded.source.ref} ${loaded.source.commit ?? ''}` : loaded.source.path}`)
}

(args.includes('--check') ? check() : sync()).catch(error => fail(error.message))
