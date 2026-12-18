export interface ExportPage<T> { items: T[], nextOffset: number | null }
export interface ExportConversation { id: string, userId: string | null, createdAt?: number, turnCount: number, reviewCount: number }
interface ExportUser { userId: string | null, displayName: string | null, conversationCount: number }
export type FeedbackExportSelection
  = { users: ExportUser[] }
    | { conversations: (ExportConversation & { owner: ExportUser })[] }

export interface ExportTurn { number: number, responseId: string, question: string, answer: string, score: number | null, comment: string | null, reviewedAt?: string | null, debug?: Record<string, unknown> | null }
export interface ExportContact { id: string, createdAt: string, message: string, name: string | null, phone: string | null, wechat: string | null, email: string | null }
export interface ExportFailure { id: string, userId: string | null, conversationId: string | null, responseId: string | null, question: string, stage: string, status: number, comment: string, code: string | null, createdAt: string }
export type ExportRow = Record<string, string | number | null>
export interface ExportTable { name: string, headers: string[], rows: ExportRow[], widths: number[] }
type PageLoader = <T>(url: string, signal: AbortSignal) => Promise<ExportPage<T>>

export async function loadExportPage<T>(url: string, signal: AbortSignal): Promise<ExportPage<T>> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store', signal })
  if (!response.ok) {
    throw new Error(accessMessage(response.status))
  }
  const data = await response.json()
  if (!Array.isArray(data.items) || !(data.nextOffset === null || Number.isSafeInteger(data.nextOffset))) {
    throw new Error('导出数据格式无效')
  }
  return data
}

async function collect<T>(path: string, signal: AbortSignal, load: PageLoader): Promise<T[]> {
  const items: T[] = []
  let offset = 0
  while (true) {
    signal.throwIfAborted()
    const page = await load<T>(`${path}${path.includes('?') ? '&' : '?'}offset=${offset}`, signal)
    items.push(...page.items)
    if (page.nextOffset === null) { return items }
    if (page.nextOffset <= offset) { throw new Error('导出分页异常，请刷新后重试') }
    offset = page.nextOffset
  }
}

export type ExportScope
  = { scope: 'all' }
    | { scope: 'users', userIds: (string | null)[] }
    | { scope: 'conversations', conversationIds: string[] }
export type ExportEvent
  = { type: 'conversations', items: ExportConversation[] }
    | { type: 'failures', items: ExportFailure[] }
    | ({ type: 'turn', conversationId: string } & ExportTurn)
    | { type: 'end' }
    | { type: 'error', message?: string }
type ExportStreamer = (scope: ExportScope, signal: AbortSignal) => AsyncIterable<ExportEvent>

function accessMessage(status: number) {
  return status === 401 ? '登录已失效，请重新登录后下载' : status === 403 ? '无管理员权限' : '导出数据读取失败，请重试'
}

function exportEvent(line: string): ExportEvent {
  let event: unknown
  try { event = JSON.parse(line) }
  catch { throw new Error('导出数据格式无效') }
  const data = event as Partial<Record<string, unknown>> | null
  const valid = data !== null && typeof data === 'object' && (
    ((data.type === 'conversations' || data.type === 'failures') && Array.isArray(data.items))
    || (data.type === 'turn' && typeof data.conversationId === 'string' && typeof data.responseId === 'string')
    || data.type === 'end' || data.type === 'error')
  if (!valid) { throw new Error('导出数据格式无效') }
  return event as ExportEvent
}

/** Reads the single NDJSON export response; long Debug lines are joined once, not per chunk. */
export async function* streamFeedbackExport(scope: ExportScope, signal: AbortSignal): AsyncGenerator<ExportEvent> {
  const response = await fetch('/api/feedback/export', {
    method: 'POST', credentials: 'include', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scope),
  })
  if (!response.ok || !response.body) { throw new Error(accessMessage(response.status)) }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending: string[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) { break }
      let start = 0
      for (let index = value.indexOf('\n'); index >= 0; index = value.indexOf('\n', start)) {
        pending.push(value.slice(start, index))
        const line = pending.join('')
        pending = []
        start = index + 1
        if (line) { yield exportEvent(line) }
      }
      pending.push(value.slice(start))
    }
    const rest = pending.join('')
    if (rest.trim()) { yield exportEvent(rest) }
  }
  finally { await reader.cancel().catch(() => {}) }
}

interface StreamedExport { conversations: ExportConversation[], failures: ExportFailure[] | null, turns: Map<string, ExportTurn[]> }

async function readExport(scope: ExportScope, signal: AbortSignal, progress: (message: string) => void, stream: ExportStreamer): Promise<StreamedExport> {
  signal.throwIfAborted()
  progress('正在读取会话列表…')
  let conversations: ExportConversation[] | null = null
  let failures: ExportFailure[] | null = null
  const turns = new Map<string, ExportTurn[]>()
  let ended = false
  for await (const event of stream(scope, signal)) {
    signal.throwIfAborted()
    if (event.type === 'error') { throw new Error(event.message || '导出数据读取失败，请重试') }
    if (event.type === 'conversations') { conversations = event.items }
    else if (event.type === 'failures') { failures = event.items }
    else if (event.type === 'turn') {
      const { type: _type, conversationId, ...turn } = event
      let list = turns.get(conversationId)
      if (!list) {
        list = []
        turns.set(conversationId, list)
        progress(`正在读取会话 ${turns.size} / ${conversations?.length ?? 0}…`)
      }
      list.push(turn)
    }
    else { ended = true }
  }
  if (!ended || !conversations) { throw new Error('导出连接中断，请重试') }
  return { conversations, failures, turns }
}

function exportedTurns(conversation: ExportConversation, turns: Map<string, ExportTurn[]>) {
  const unique = [...new Map((turns.get(conversation.id) ?? []).map(turn => [turn.responseId, turn])).values()]
  if (unique.length < conversation.turnCount) { throw new Error('会话记录在导出期间发生变化，请刷新后重新下载') }
  return unique
}

const excelCellTextLimit = 32767

const debugSummaryHeaders = ['交付结果', '异常阶段', '错误码或原因', '审核尝试次数', '最终审核裁决', 'Safety 等级', '路由 Capsule', '总耗时（ms）', '请求 ID']
const debugSummaryWidths = [16, 26, 38, 16, 18, 20, 24, 17, 38]

function debugDetailTable(): ExportTable {
  return { name: 'Debug 明细', headers: ['会话ID', '轮次', '回答ID', 'JSON 路径', '分段', '值'], widths: [38, 10, 38, 65, 10, 100], rows: [] }
}

function debugRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
}

function summaryText(value: unknown): string | null {
  return typeof value === 'string' && value && value.length <= excelCellTextLimit ? value : null
}

function debugSummary(debug: ExportTurn['debug']): ExportRow {
  const diagnostics = debugRecord(debug?.diagnostics)
  const error = debugRecord(debug?.error)
  const guard = debugRecord(debug?.output_guard)
  const attempts = Array.isArray(guard?.attempts) ? guard.attempts : undefined
  const lastAttempt = debugRecord(attempts?.at(-1))
  const total = debugRecord(debug?.timings)?.total_ms ?? diagnostics?.elapsed_ms
  return {
    交付结果: summaryText(guard?.delivery_kind) ?? (error ? 'error' : null),
    异常阶段: summaryText(diagnostics?.stage) ?? summaryText(error?.stage),
    错误码或原因: summaryText(diagnostics?.code) ?? summaryText(guard?.fallback_reason) ?? summaryText(error?.code),
    审核尝试次数: attempts?.length ?? null,
    最终审核裁决: summaryText(lastAttempt?.verdict) ?? summaryText(lastAttempt?.action)?.toLowerCase() ?? (attempts?.length ? null : summaryText(guard?.status)),
    'Safety 等级': summaryText(debugRecord(debug?.safety)?.level),
    '路由 Capsule': summaryText(debugRecord(debug?.route)?.capsule_id),
    '总耗时（ms）': typeof total === 'number' && Number.isFinite(total) ? total : null,
    '请求 ID': summaryText(diagnostics?.request_id),
  }
}

function writeDebugValue(rows: ExportRow[], identity: ExportRow, path: string, value: unknown) {
  const json = JSON.stringify(value)
  if (json.length <= excelCellTextLimit) {
    rows.push({ ...identity, 'JSON 路径': path, 分段: null, 值: json })
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const suffix = Array.isArray(value) ? `[${key}]` : debugPropertyPath(key)
      writeDebugValue(rows, identity, `${path}${suffix}`, child)
    }
    return
  }
  // Preserve complete Unicode characters when a scalar needs continuation rows.
  const chunks = json.match(/[\s\S]{1,16000}/gu) ?? []
  for (const [index, chunk] of chunks.entries()) {
    rows.push({ ...identity, 'JSON 路径': path, 分段: index + 1, 值: chunk })
  }
}

function debugPropertyPath(key: string) {
  return /^[a-z_$][\w$]*$/i.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`
}

function appendTurnDebug(details: ExportTable, conversationId: string, turn: ExportTurn): ExportRow {
  const identity = { 会话ID: conversationId, 轮次: turn.number, 回答ID: turn.responseId }
  for (const [key, value] of Object.entries(turn.debug ?? {})) {
    writeDebugValue(details.rows, identity, `$${debugPropertyPath(key)}`, value)
  }
  return debugSummary(turn.debug)
}

function selectedTables(conversations: ExportConversation[], turns: Map<string, ExportTurn[]>): ExportTable[] {
  const tables: ExportTable[] = []
  const details = debugDetailTable()
  for (const [index, conversation] of conversations.entries()) {
    const unique = exportedTurns(conversation, turns)
    const metadata = {
      会话ID: conversation.id, 用户ID: conversation.userId ?? '游客',
      创建时间: conversation.createdAt == null ? null : new Date(conversation.createdAt * 1000).toISOString(),
    }
    const table: ExportTable = {
      name: `${index + 1} - ${conversation.id.slice(0, 8)}`,
      headers: ['会话ID', '用户ID', '创建时间', '轮次', '问题', '回答', '评分', '反馈建议', '评价时间', '回答ID', ...debugSummaryHeaders],
      widths: [38, 36, 28, 10, 60, 90, 10, 60, 28, 38, ...debugSummaryWidths],
      rows: [],
    }
    table.rows = unique.length ? unique.map(turn => ({
      ...metadata, 轮次: turn.number, 问题: turn.question, 回答: turn.answer,
      评分: turn.score, 反馈建议: turn.comment, 评价时间: turn.reviewedAt ?? null,
      回答ID: turn.responseId, ...appendTurnDebug(details, conversation.id, turn),
    })) : [metadata]
    tables.push(table)
  }
  return [...tables, details]
}

export async function collectSelectedFeedbackExport(
  conversations: ExportConversation[], signal: AbortSignal,
  progress: (message: string) => void, stream: ExportStreamer = streamFeedbackExport,
): Promise<ExportTable[]> {
  const data = await readExport({ scope: 'conversations', conversationIds: conversations.map(item => item.id) }, signal, progress, stream)
  // Prefer current server counts; a conversation no longer listed keeps the dashboard's count,
  // so a selection that lost its turns still fails instead of exporting silently empty.
  const current = new Map(data.conversations.map(item => [item.id, item]))
  return selectedTables(conversations.map(item => current.get(item.id) ?? item), data.turns)
}

export async function collectSelectedUserFeedbackExport(
  userIds: (string | null)[], signal: AbortSignal,
  progress: (message: string) => void, stream: ExportStreamer = streamFeedbackExport,
): Promise<ExportTable[]> {
  const data = await readExport({ scope: 'users', userIds }, signal, progress, stream)
  const conversations = new Map<string, ExportConversation>()
  for (const userId of userIds) {
    for (const item of data.conversations) {
      if ((item.userId ?? null) === userId) { conversations.set(item.id, item) }
    }
  }
  if (!conversations.size) { throw new Error('所选用户当前没有可导出的会话，请刷新后重试') }
  return selectedTables([...conversations.values()], data.turns)
}

export async function collectFeedbackExport(
  section: 'chat' | 'contact', signal: AbortSignal,
  progress: (message: string) => void, load: PageLoader = loadExportPage,
  stream: ExportStreamer = streamFeedbackExport,
): Promise<ExportTable[]> {
  if (section === 'contact') {
    progress('正在读取全部在线留言…')
    const contacts = await collect<ExportContact>('/api/contact', signal, load)
    const unique = [...new Map(contacts.map(item => [item.id, item])).values()]
    return [{ name: '在线留言', headers: ['id', 'createdAt', 'message', 'name', 'phone', 'wechat', 'email'], widths: [38, 28, 80, 18, 22, 24, 32], rows: unique.map(item => ({
      id: item.id, createdAt: item.createdAt, message: item.message,
      name: item.name, phone: item.phone, wechat: item.wechat, email: item.email,
    })) }]
  }
  const data = await readExport({ scope: 'all' }, signal, progress, stream)
  if (!data.failures) { throw new Error('失败记录读取失败，请重试') }
  const conversations = [...new Map(data.conversations.map(item => [item.id, item])).values()]
  const details = debugDetailTable()
  const table: ExportTable = {
    name: '聊天评价',
    headers: ['会话ID', '用户ID', '轮次', '回答ID', '问题', '回答', '评分', '反馈建议', '评价时间', ...debugSummaryHeaders],
    widths: [38, 36, 10, 38, 60, 90, 10, 60, 28, ...debugSummaryWidths],
    rows: [],
  }
  for (const conversation of conversations) {
    table.rows.push(...exportedTurns(conversation, data.turns).map(turn => ({
      会话ID: conversation.id, 用户ID: conversation.userId || '游客',
      轮次: turn.number, 回答ID: turn.responseId, 问题: turn.question, 回答: turn.answer,
      评分: turn.score, 反馈建议: turn.comment, 评价时间: turn.reviewedAt || null,
      ...appendTurnDebug(details, conversation.id, turn),
    })))
  }
  const uniqueFailures = [...new Map(data.failures.map(item => [item.id, item])).values()]
  return [
    { name: '会话汇总', headers: ['会话ID', '用户ID', '创建时间', '对话轮数', '评价条数'], widths: [38, 36, 28, 14, 14], rows: conversations.map(item => ({
      会话ID: item.id, 用户ID: item.userId || '游客',
      创建时间: item.createdAt == null ? null : new Date(item.createdAt * 1000).toISOString(),
      对话轮数: item.turnCount, 评价条数: item.reviewCount,
    })) },
    table,
    { name: '失败记录', headers: ['记录ID', '会话ID', '用户ID', '回答ID', '用户输入', '失败阶段', '错误状态', '错误代码', '评价（失败原因）', '记录时间', '来源'], widths: [38, 38, 36, 38, 60, 24, 14, 30, 80, 28, 24], rows: uniqueFailures.map(item => ({
      记录ID: item.id, 会话ID: item.conversationId, 用户ID: item.userId || '游客', 回答ID: item.responseId,
      用户输入: item.question, 失败阶段: item.stage === 'create_conversation' ? '建立会话失败' : '生成回答失败',
      错误状态: item.status || null, 错误代码: item.code, '评价（失败原因）': item.comment, 记录时间: item.createdAt, 来源: '浏览器失败报告',
    })) },
    details,
  ]
}

function filenameUser(user: ExportUser) {
  return (user.displayName?.trim() || user.userId || '游客').replace(/[\\/:*?"<>|]/g, '_')
}

export function feedbackChatFilename(selection?: FeedbackExportSelection, date = new Date()): string {
  const prefix = '小安_聊天评价'
  if (selection && 'users' in selection && selection.users.length === 1) {
    return `${prefix}_${filenameUser(selection.users[0])}.xlsx`
  }
  if (selection && 'conversations' in selection && selection.conversations.length) {
    const [first] = selection.conversations
    const username = filenameUser(first.owner)
    if (selection.conversations.length === 1) { return `${prefix}_${username}_${first.id}.xlsx` }
    if (selection.conversations.every(conversation => conversation.userId === first.userId)) {
      if (selection.conversations.length === first.owner.conversationCount) { return `${prefix}_${username}.xlsx` }
      return `${prefix}_${username}_${first.id}等.xlsx`
    }
  }
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
  return `${prefix}_多用户_${day}.xlsx`
}

/** JSON strings stay string cells, including values beginning with '=' or '+'. */
export async function downloadFeedbackWorkbook(tables: ExportTable[], section: 'chat' | 'contact', signal: AbortSignal, selection?: FeedbackExportSelection) {
  const XLSX = await import('xlsx')
  signal.throwIfAborted()
  const workbook = XLSX.utils.book_new()
  for (const table of tables) {
    if (table.rows.length > 1048575) { throw new Error('记录数量超过 Excel 单表上限，请缩小导出范围') }
    if (table.rows.some(row => Object.values(row).some(value => typeof value === 'string' && value.length > excelCellTextLimit))) {
      throw new Error('记录包含超过 Excel 单格上限的长文本，无法完整导出；请联系维护者处理')
    }
    const sheet = XLSX.utils.json_to_sheet(table.rows, { header: table.headers })
    sheet['!cols'] = table.widths.map(wch => ({ wch }))
    sheet['!autofilter'] = { ref: sheet['!ref']! }
    XLSX.utils.book_append_sheet(workbook, sheet, table.name)
  }
  const filename = section === 'chat'
    ? feedbackChatFilename(selection)
    : `小安_在线留言_${new Date().toISOString().replace(/[:.]/g, '-')}.xlsx`
  XLSX.writeFile(workbook, filename, { bookType: 'xlsx', compression: true })
}
