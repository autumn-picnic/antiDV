import { createParser } from 'eventsource-parser'
import type { ChatDebug, CompletedResponse, ConversationSummary, ConversationView, GuardDiagnostic, ReplyStage, StageUpdate } from '../types/chatflow'
import type { FailureInput } from '../lib/feedback/failure-validation'

export class ChatApiError extends Error {
  conversationId?: string
  constructor(public status: number, message: string, public responseId?: string, public guard?: GuardDiagnostic, public code?: string, public fallback?: FixedFallback, public debug?: ChatDebug) {
    super(message)
  }
}

function errorDebug(value: unknown): ChatDebug | undefined {
  const diagnostics = (value as { debug?: { diagnostics?: unknown } } | null)?.debug?.diagnostics
  if (!diagnostics || typeof diagnostics !== 'object' || Array.isArray(diagnostics)) { return undefined }
  const allowed = ['request_id', 'started_at_utc', 'elapsed_ms', 'deployment_revision', 'models',
    'stage', 'error_type', 'code', 'status_code', 'provider_request_id', 'transport_kind', 'guard_reason',
    'content_filter_signals', 'filter_policy_version', 'response_stream_attempts', 'first_content_received',
    'stages', 'response_attempt_events']
  return { diagnostics: Object.fromEntries(Object.entries(diagnostics).filter(([key]) => allowed.includes(key))) }
}

export interface FixedFallback { kind: 'fixed_support', version: string, message: string, resource_url: string, variant?: 'neutral' | 'general' | 'self_harm' | 'medical', details?: string, can_continue?: boolean }

function fixedFallback(value: unknown): FixedFallback | undefined {
  const fallback = (value as { fallback?: Partial<FixedFallback> } | null)?.fallback
  if (fallback?.kind !== 'fixed_support' || typeof fallback.version !== 'string'
    || typeof fallback.message !== 'string' || !fallback.message.trim()
    || fallback.resource_url !== 'https://xiaoan.app/resources') { return undefined }
  if (fallback.variant !== undefined && !['neutral', 'general', 'self_harm', 'medical'].includes(fallback.variant)) { return undefined }
  if (fallback.details !== undefined && typeof fallback.details !== 'string') { return undefined }
  if (fallback.can_continue !== undefined && typeof fallback.can_continue !== 'boolean') { return undefined }
  return fallback as FixedFallback
}

function httpMessage(status: number) {
  if (status === 202) { return '变更已提交，恢复保护记录仍在同步。请稍后刷新状态；目前尚未确认完成。' }
  if (status === 409) { return '设置已在其他请求中更新，请刷新状态后重新选择' }
  if (status === 404) { return '会话已过期或不可访问，请新建对话' }
  if (status === 403) { return '请求未获允许，请检查服务配置' }
  if (status === 422) { return '请输入 1–4000 字的消息' }
  if (status === 429) { return '请求过于频繁，请稍后重试' }
  return '小安暂时无法提供服务，请稍后重试'
}

const conflicts = new Map([
  ['request_in_progress', '这条消息仍在处理中，请稍后刷新会话记录。'],
  ['request_failed', '这条消息未能完成，已保存失败记录。请刷新会话记录。'],
  ['request_expired', '这条消息的记录已过期，请核对会话记录。'],
  ['request_mismatch', '消息内容或设置已变化，请核对会话记录。'],
  ['guest_session_required', '请允许浏览器使用 Cookie 后重新发起对话。'],
])

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(`/v1${path}`, { ...init, credentials: 'include', cache: 'no-store' })
  if (!response.ok || response.status === 202) {
    if (response.status === 409) {
      const data = await response.json().catch(() => null)
      const message = conflicts.get(data?.code)
      if (message) {
        const seconds = Number(response.headers.get('Retry-After'))
        const wait = data.code === 'request_in_progress' && Number.isSafeInteger(seconds) && seconds > 0
          ? `建议 ${seconds} 秒后再试。` : ''
        const error = new ChatApiError(409, message + wait,
          typeof data.response_id === 'string' ? data.response_id : undefined, undefined, data.code)
        if (typeof data.conversation_id === 'string') { error.conversationId = data.conversation_id }
        throw error
      }
      throw new ChatApiError(409, httpMessage(409))
    }
    if (response.status === 503 && response.headers.get('content-type')?.includes('application/json')) {
      const body = await response.json().catch(() => null)
      const detail = body?.detail ?? body
      const fallback = fixedFallback(detail)
      if (fallback) { throw new ChatApiError(response.status, fallback.message,
        typeof detail?.response_id === 'string' ? detail.response_id : undefined,
        undefined, undefined, fallback, errorDebug(detail)) }
    }
    await response.body?.cancel()
    throw new ChatApiError(response.status, httpMessage(response.status))
  }
  return response
}

/** In-memory only. A retry must never bootstrap a different guest after a send. */
export interface ChatRequest { requestId: string, bootstrapped?: boolean }

async function bootstrap(operation: ChatRequest, signal?: AbortSignal) {
  if (operation.bootstrapped) { return }
  await request('/conversations/bootstrap', { method: 'POST', signal })
  operation.bootstrapped = true
}

export async function createConversation(signal?: AbortSignal, temporary = false, operation: ChatRequest = { requestId: crypto.randomUUID() }): Promise<{ conversation_id: string, policy?: import('../types/privacy').ConversationPolicy }> {
  await bootstrap(operation, signal)
  const query = new URLSearchParams({ request_id: operation.requestId })
  if (temporary) { query.set('temporary', 'true') }
  const data = await (await request(`/conversations?${query}`, { method: 'POST', signal })).json()
  if (typeof data.conversation_id !== 'string' || !data.conversation_id) { throw new ChatApiError(502, '会话服务返回格式无效') }
  return data
}

export async function claimGuestHistory(flowId: string, userId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ handoff_id: flowId, expected_user: userId })
  const { claimed_count, current_id } = await (await request(`/me/claim-guest?${query}`, { method: 'POST', signal })).json()
  if (!Number.isSafeInteger(claimed_count) || claimed_count < 0 || (current_id !== null && typeof current_id !== 'string')) {
    throw new ChatApiError(502, '游客历史返回格式无效')
  }
  return { claimed_count, current_id } as { claimed_count: number, current_id: string | null }
}

export async function fetchConversationPage(offset: number, recent: boolean, signal?: AbortSignal, limit = 100) {
  const page = await (await request(`/conversations?limit=${limit}&offset=${offset}${recent ? '&recent=true' : ''}`, { signal })).json()
  if (!Array.isArray(page.items) || page.items.some((item: ConversationSummary) => typeof item.id !== 'string')) {
    throw new ChatApiError(502, '会话列表格式无效')
  }
  if (page.next_offset != null && (!Number.isInteger(page.next_offset) || page.next_offset <= offset)) {
    throw new ChatApiError(502, '会话分页格式无效')
  }
  return page as { items: ConversationSummary[], next_offset: number | null }
}

export async function fetchConversations(signal?: AbortSignal, recent = false): Promise<ConversationSummary[]> {
  const items: ConversationSummary[] = []
  let offset: number | null = 0
  while (offset != null) {
    const page = await fetchConversationPage(offset, recent, signal)
    items.push(...page.items)
    offset = page.next_offset
  }
  return items
}

export async function fetchModelConversationTitle(id: string, generate: boolean, signal?: AbortSignal): Promise<string | null> {
  const data = await (await request(`/conversations/${encodeURIComponent(id)}/title`, { method: generate ? 'POST' : 'GET', signal })).json()
  if (data.title == null) { return null }
  if (typeof data.title !== 'string' || data.title !== data.title.trim() || Array.from(data.title).length < 2
    || Array.from(data.title).length > 24 || /[\r\n<>]/.test(data.title)) {
    throw new ChatApiError(502, '会话标题格式无效')
  }
  return data.title
}

/** Title previews need only the earliest retained turn, never the full transcript. */
export async function fetchConversationFirstMessage(id: string, signal?: AbortSignal): Promise<string> {
  const page: ConversationView = await (await request(`/conversations/${encodeURIComponent(id)}?limit=1&after=0&include_debug=false`, { signal })).json()
  if (page.conversation_id !== id || !Array.isArray(page.turns)
    || page.turns.some(turn => typeof turn.user !== 'string')) {
    throw new ChatApiError(502, '会话记录格式无效')
  }
  return page.turns[0]?.user || ''
}

export async function fetchConversation(id: string, signal?: AbortSignal): Promise<ConversationView> {
  const turns: ConversationView['turns'] = []
  let after = 0
  while (true) {
    const page: ConversationView = await (await request(`/conversations/${encodeURIComponent(id)}?limit=100&include_debug=false&after=${after}`, { signal })).json()
    if (page.conversation_id !== id || !Array.isArray(page.turns)
      || page.turns.some(turn => typeof turn.user !== 'string' || typeof turn.assistant !== 'string')) {
      throw new ChatApiError(502, '会话记录格式无效')
    }
    turns.push(...page.turns)
    if (page.next_after == null) { return { ...page, turns } }
    if (!Number.isInteger(page.next_after) || page.next_after <= after) { throw new ChatApiError(502, '记录分页格式无效') }
    after = page.next_after
  }
}

export async function fetchConversationLatest(id: string, signal?: AbortSignal, before?: number, limit = 50): Promise<ConversationView> {
  const query = new URLSearchParams({ limit: String(limit), latest: 'true', include_debug: 'false' })
  if (before !== undefined) { query.set('before', String(before)) }
  const page: ConversationView = await (await request(`/conversations/${encodeURIComponent(id)}?${query}`, { signal })).json()
  if (page.conversation_id !== id || !Array.isArray(page.turns)
    || page.turns.some(turn => typeof turn.user !== 'string' || typeof turn.assistant !== 'string')
    || (page.next_before !== null && (!Number.isSafeInteger(page.next_before) || page.next_before! <= 0
      || (before !== undefined && page.next_before! >= before)))) {
    throw new ChatApiError(502, '会话记录格式无效')
  }
  return page
}

export async function fetchCurrentConversation(signal?: AbortSignal): Promise<ConversationView | null> {
  let response: Response
  try { response = await request('/conversations/current?include_debug=false', { signal }) }
  catch (error) {
    if (error instanceof ChatApiError && error.status === 404) { return null }
    throw error
  }
  const current = await response.json()
  if (typeof current.conversation_id !== 'string') { throw new ChatApiError(502, '当前会话格式无效') }
  // Account-mode /current contains at most 100 turns; use the paginated endpoint.
  return fetchConversation(current.conversation_id, signal)
}

export async function deleteConversation(id: string) {
  await request(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface StreamCallbacks {
  onStart?: (responseId: string, newId?: string) => void
  onDelta: (text: string) => void
  onReasoningDelta?: (text: string) => void
  /** Progress before the first visible text. Carries no topic, route or safety data. */
  onStage?: (update: StageUpdate) => void
}

const REPLY_STAGES: readonly ReplyStage[] = ['understand', 'protect', 'prepare', 'compose', 'check']

/** Unknown stage names are ignored so the backend can add stages before the frontend knows them. */
function stageUpdate(value: unknown): StageUpdate | undefined {
  const data = value as { stage?: unknown, redacted_count?: unknown } | null
  if (!REPLY_STAGES.includes(data?.stage as ReplyStage)) { return undefined }
  const count = data?.redacted_count
  return {
    stage: data!.stage as ReplyStage,
    redactedCount: typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= 999 ? count : undefined,
  }
}

function guardDiagnostic(value: unknown): GuardDiagnostic | undefined {
  const guard = (value as { debug?: { output_guard?: GuardDiagnostic } } | null)?.debug?.output_guard
  return guard && ['allow', 'block', 'inconclusive'].includes(guard.status) && typeof guard.regenerated === 'boolean'
    ? guard as GuardDiagnostic
    : undefined
}

/** Success means completed, never EOF. This function never retries generation. */
export async function readChatStream(
  response: Response,
  conversationId: string,
  callbacks: StreamCallbacks,
  idleTimeoutMs = 60000,
): Promise<CompletedResponse> {
  if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
    await response.body?.cancel()
    throw new ChatApiError(502, '服务未返回流式回复，请稍后重试')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let responseId: string | undefined
  let completed: CompletedResponse | undefined
  let sawDebug = false
  let debug: ChatDebug | undefined
  let lastWasCR = false
  const parser = createParser((event) => {
    if (event.type !== 'event' || completed) { return }
    const data = JSON.parse(event.data)
    const creating = conversationId === '-1' && !responseId
    if (creating && event.event === 'start' && typeof data?.conversation_id === 'string' && /^[a-zA-Z0-9_-]+$/.test(data.conversation_id) && data.conversation_id !== '-1') { conversationId = data.conversation_id }
    if (!data || conversationId === '-1' || data.conversation_id !== conversationId || typeof data.response_id !== 'string' || !data.response_id) {
      throw new ChatApiError(502, '回复标识不一致', responseId)
    }
    if (!responseId) {
      if (event.event !== 'start') { throw new ChatApiError(502, '回复缺少开始事件') }
      responseId = data.response_id
      callbacks.onStart?.(data.response_id, creating ? conversationId : undefined)
      return
    }
    if (data.response_id !== responseId) { throw new ChatApiError(502, '回复标识不一致', responseId) }
    switch (event.event) {
      case 'delta':
        if (sawDebug || typeof data.delta !== 'string') { throw new ChatApiError(502, '回复片段格式无效', responseId) }
        callbacks.onDelta(data.delta)
        break
      case 'reasoning_delta':
        if (sawDebug || typeof data.delta !== 'string') { throw new ChatApiError(502, '推理片段格式无效', responseId) }
        callbacks.onReasoningDelta?.(data.delta)
        break
      case 'stage': {
        // Progress hints never fail a reply; malformed or late ones are dropped.
        const update = sawDebug ? undefined : stageUpdate(data)
        if (update) { callbacks.onStage?.(update) }
        break
      }
      case 'start':
        throw new ChatApiError(502, '重复的开始事件', responseId)
      case 'debug':
        if (sawDebug) { throw new ChatApiError(502, '重复的调试事件', responseId) }
        sawDebug = true
        if (data.debug && typeof data.debug === 'object') { debug = data.debug }
        break // Diagnostics stay separate from visible and exported answer text.
      case 'completed':
        if (!['normal', 'unclear', 'immediate_danger', 'self_harm'].includes(data.safety_level)) {
          throw new ChatApiError(502, '安全状态格式无效', responseId)
        }
        completed = { ...data, debug }
        break
      case 'error':
        throw new ChatApiError(503, fixedFallback(data)?.message || '本次回复未完成，请稍后手动重试', responseId, guardDiagnostic(data),
          ['storage_unavailable', 'account_disabled', 'conversation_conflict', 'service_unavailable'].includes(data.code) ? data.code : undefined, fixedFallback(data), errorDebug(data))
      default:
        // Forward compatible: newer backends may add informational events.
        break
    }
  })
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ChatApiError(0, '连接超时，请先检查会话记录', responseId)), idleTimeoutMs)
        }),
      ]).finally(() => clearTimeout(timer))
      if (chunk.done) { throw new ChatApiError(0, '连接中断，请先检查会话记录', responseId) }
      // v1 parser loses CRLF state when CR and LF arrive in separate chunks.
      // Normalize line endings while retaining that state across network reads.
      let normalized = ''
      for (const char of decoder.decode(chunk.value, { stream: true })) {
        if (char === '\n' && lastWasCR) { lastWasCR = false; continue }
        normalized += char === '\r' ? '\n' : char
        lastWasCR = char === '\r'
      }
      if (normalized) { parser.feed(normalized) }
      if (completed) { return completed }
    }
  }
  catch (error) {
    if (error instanceof ChatApiError) { throw error }
    throw new ChatApiError(0, '回复中断或格式无效，请先检查会话记录', responseId)
  }
  finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export async function sendChatMessage(id: string, message: string, callbacks: StreamCallbacks, signal: AbortSignal, debug = false, operation: ChatRequest = { requestId: crypto.randomUUID() }) {
  if (!message.trim() || Array.from(message).length > 4000) { throw new ChatApiError(422, httpMessage(422)) }
  if (id === '-1') { await bootstrap(operation, signal) }
  const response = await request(`/conversations/${id === '-1' ? 'new' : encodeURIComponent(id)}/responses/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    body: JSON.stringify({ message, debug, request_id: operation.requestId }),
    signal,
  })
  return readChatStream(response, id, callbacks)
}

export async function fetchReviews(conversationId: string, signal?: AbortSignal): Promise<Record<string, { score: number, comment: string }>> {
  const response = await fetch(`/v1/reviews?conversationId=${encodeURIComponent(conversationId)}`, { credentials: 'include', cache: 'no-store', signal })
  if (!response.ok) { throw new ChatApiError(response.status, '评价暂时无法读取') }
  const data = await response.json()
  return Object.fromEntries(data.items.map((item: { responseId: string, score: number, comment: string }) => [item.responseId, { score: item.score, comment: item.comment }]))
}

export async function saveReview(conversationId: string, responseId: string, review: { score: number, comment: string }) {
  const response = await fetch('/v1/reviews', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId, responseId, ...review }),
  })
  if (!response.ok) { throw new ChatApiError(response.status, response.status === 401 ? '登录已失效，请重新登录' : '评价未保存，请重试') }
}

export async function saveChatFailure(failure: FailureInput) {
  const response = await fetch('/v1/feedback/failures', {
    method: 'POST', credentials: 'include', cache: 'no-store', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(failure),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) { throw new Error('失败记录暂未保存') }
}

export async function fetchTurnDebug(id: string, number: number, responseId: string) {
  const page: ConversationView = await (await request(`/conversations/${encodeURIComponent(id)}?limit=1&after=${number - 1}&include_debug=true`)).json()
  return page.conversation_id === id && page.turns[0]?.response_id === responseId ? page.turns[0].debug : null
}
