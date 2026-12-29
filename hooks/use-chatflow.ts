'use client'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { readHistoryState, writeHistoryState } from '../lib/auth/guest-history'
import { summarizeConversationTitle } from '../utils/conversation-title'
import { createStreamRenderer } from '../utils/stream-renderer'
import { ChatApiError, claimGuestHistory, fetchModelConversationTitle, fetchConversationFirstMessage, createConversation, deleteConversation, fetchConversation, fetchConversationLatest, fetchConversationPage, fetchConversations, fetchCurrentConversation, sendChatMessage, fetchReviews, saveReview, saveChatFailure } from '../service'
import type { ConversationItem } from '../types/app'
import type { ChatRequest } from '../service'
import type { ConversationView, DebugChatItem, GuardDiagnostic, ChatDebug, ReplyWaiting } from '../types/chatflow'
import { localFallback } from '../lib/chat/local-fallback'

function suggestedQuestions(value: unknown): string[] | undefined {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).map(item => item.trim()))] : undefined
}

function chatItems(view: ConversationView): DebugChatItem[] {
  return view.turns.flatMap((turn, index) => {
    const id = turn.response_id || `${view.conversation_id}-${turn.number ?? index}`
    return [
      { id: `question-${id}`, content: turn.user, isAnswer: false },
      { id, content: turn.assistant, historyTurn: turn.number ? { id: view.conversation_id, number: turn.number } : undefined, isAnswer: true, safetyLevel: turn.safety_level || undefined, suggestedQuestions: suggestedQuestions(turn.suggested_questions), debug: turn.debug, reasoning: turn.reasoning, fallback: turn.status === 'failed' ? turn.fallback : undefined },
    ]
  })
}

function errorMessage(error: unknown) {
  return error instanceof ChatApiError ? error.message : '暂时无法连接小安，请稍后重试'
}

export interface ChatOperation { id: string, conversationId: string, kind: 'sending' | 'completed' | 'stopped' | 'failed', content?: string, responseId?: string, safetyLevel?: import('../types/chatflow').SafetyLevel }

interface Retry extends ChatRequest { origin: string, authKey?: string, signedIn: boolean, responseId?: string }
interface Failure { message: string, query?: string, conversationId?: string, responseId?: string, needsRecovery?: boolean, debug?: ChatDebug, guard?: GuardDiagnostic, attemptId?: string, fallback?: ChatApiError['fallback'], localTurn?: DebugChatItem[], retry?: Retry, savedFailure?: boolean }

/** The user's message plus a fixed reply, so a failed turn never vanishes from the thread. */
function failedTurn(id: string, message: string, options: { delivered: boolean, fallback?: ChatApiError['fallback'], debug?: ChatDebug }): DebugChatItem[] {
  // Backend fallback first; otherwise the same approved copy the backend uses.
  const fallback = options.fallback ?? localFallback()
  const question: DebugChatItem = { id: `question-${id}`, content: message, isAnswer: false, delivery: options.delivered ? undefined : 'unsent', localFailure: true }
  // With the backend fallback disabled, keep the user's message without inventing a reply.
  return fallback
    ? [question, { id, content: fallback.details || fallback.message, isAnswer: true, fallback, feedbackDisabled: true, debug: options.debug, localFailure: true }]
    : [question]
}

function withoutTrailingFailure(list: DebugChatItem[]) {
  let end = list.length
  while (end > 0 && list[end - 1].localFailure) { end -= 1 }
  return end === list.length ? list : list.slice(0, end)
}

export default function useChatflow({ authReady, signedIn, debug = false, onCompleted, historyOpen = false, authKey, historyReturn }: { historyReturn?: 'import' | 'skip' | 'cancel', authReady: boolean, signedIn: boolean, debug?: boolean, onCompleted: () => void, historyOpen?: boolean, authKey?: string }) {
  const [conversationList, setConversationList] = useState<ConversationItem[]>([])
  const [conversationId, setConversationId] = useState('-1')
  const [policyView, setPolicyView] = useState<Pick<ConversationView, 'conversation_id' | 'policy'> | null>(null)
  const conversationPolicy = policyView?.conversation_id === conversationId ? policyView.policy : null
  const [chatList, setChatList] = useState<DebugChatItem[]>([])
  const firstReplyStart = useRef<number | null>(null)
  useLayoutEffect(() => {
    const start = firstReplyStart.current
    const last = chatList.at(-1)
    if (typeof requestAnimationFrame === 'undefined' || start == null || !last?.isAnswer || !last.content || last.fallback) { return }
    firstReplyStart.current = null
    requestAnimationFrame(() => requestAnimationFrame(() => performance.measure('xiaoan.first-message-visible', { start, end: performance.now() })))
  }, [chatList])
  const [busy, setBusy] = useState(true)
  const [isResponding, setResponding] = useState(false)
  const debugEnabled = debug
  const [reviewError, setReviewError] = useState('')
  const [operation, setOperation] = useState<ChatOperation | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const creation = useRef<(ChatRequest & { temporary: boolean }) | null>(null)
  const [olderHistory, setOlderHistory] = useState<{ id: string, before: number } | null>(null)
  const [historyImport, setHistoryImport] = useState<{ status: 'loading' | 'success' | 'error', count?: number } | null>(null)
  const importRequest = useRef<AbortController | null>(null)
  const interaction = useRef(0)
  const lock = useRef(true)
  const controller = useRef<AbortController | null>(null)
  const renderer = useRef<ReturnType<typeof createStreamRenderer> | null>(null)
  const cancelSend = useRef<(() => void) | null>(null)
  const mounted = useRef(true)

  const titles = useRef(new Map<string, string>())
  const generatedTitles = useRef(new Set<string>())
  const titleRequests = useRef(new Map<string, AbortController>())
  function applyModelTitle(id: string, title: string) {
    generatedTitles.current.add(id)
    titles.current.set(id, title)
    setConversationList(list => list.map(item => item.id === id ? { ...item, name: title } : item))
  }
  async function updateModelTitle(id: string, generate: boolean) {
    if (titleRequests.current.has(id)) {
      if (!generate) { return }
      titleRequests.current.get(id)?.abort()
    }
    const abort = new AbortController()
    titleRequests.current.set(id, abort)
    try {
      const title = await fetchModelConversationTitle(id, generate, abort.signal)
      if (!abort.signal.aborted && mounted.current && title) { applyModelTitle(id, title) }
    }
    catch { /* Keep the extractive title; title errors never interrupt the chat. */ }
    finally { if (titleRequests.current.get(id) === abort) { titleRequests.current.delete(id) } }
  }
  function rememberTitle(id: string, message: string) {
    if (generatedTitles.current.has(id)) { return }
    const title = summarizeConversationTitle(message)
    titles.current.set(id, title)
    setConversationList(list => list.map(item => item.id === id ? { ...item, name: title } : item))
  }

  const removedDuringInit = useRef(new Set<string>())
  const listRevision = useRef(0)
  const [nextPage, setNextPage] = useState<(() => Promise<void>) | null>(null)
  async function refreshList(signal?: AbortSignal) {
    const revision = ++listRevision.current
    setNextPage(null)
    const rows = await fetchConversations(signal, signedIn)
    if (mounted.current && !signal?.aborted && revision === listRevision.current) {
      setConversationList(rows.map(row => ({
        id: row.id,
        name: titles.current.get(row.id) || '未命名对话',
        inputs: null,
        introduction: '',
      })))
    }
    return rows
  }

  async function importGuestHistory(flowId: string, signal: AbortSignal) {
    setHistoryImport({ status: 'loading' })
    const result = await claimGuestHistory(flowId, authKey!, AbortSignal.any([signal, AbortSignal.timeout(5000)]))
    signal.throwIfAborted()
    writeHistoryState(`pending:${authKey}`, null)
    setHistoryImport(result.claimed_count ? { status: 'success', count: result.claimed_count } : null)
    return result
  }

  async function openHistory(ids: (string | null | undefined)[], signal: AbortSignal, selection = interaction.current) {
    for (const id of new Set(ids)) {
      if (!id || signal.aborted || selection !== interaction.current) { continue }
      let view: ConversationView
      try { view = await fetchConversationLatest(id, signal, undefined, 8) }
      catch (error) {
        if (error instanceof ChatApiError && error.status === 404) { continue }
        throw error
      }
      if (!view.turns.length) { continue }
      if (!signal.aborted && selection === interaction.current) {
        setConversationId(id)
        setPolicyView({ conversation_id: id, policy: view.policy })
        setChatList(chatItems(view))
        setOlderHistory(view.next_before == null ? null : { id, before: view.next_before })
        rememberTitle(id, view.turns[0]?.user || '')
        void updateModelTitle(id, false)
      }
      return true
    }
    return false
  }

  async function retryHistoryImport(restore = true) {
    if (!authKey || importRequest.current) { return }
    const flowId = readHistoryState(`pending:${authKey}`) || crypto.randomUUID()
    const selected = interaction.current
    writeHistoryState(`pending:${authKey}`, flowId)
    const abort = new AbortController()
    importRequest.current = abort
    let result: Awaited<ReturnType<typeof claimGuestHistory>>
    try {
      result = await importGuestHistory(flowId, abort.signal)
      if (!result.claimed_count) { setHistoryImport({ status: 'success', count: 0 }) }
    }
    catch {
      if (!abort.signal.aborted) { setHistoryImport({ status: 'error' }) }
      if (importRequest.current === abort) { importRequest.current = null }
      return
    }
    try {
      const rows = await refreshList(abort.signal)
      if (restore && !lock.current && selected === 0 && result.claimed_count) {
        await openHistory([readHistoryState('guest'), result.current_id, ...rows.filter(row => row.last_completed_at != null).map(row => row.id)], abort.signal, selected)
      }
      writeHistoryState('guest', null)
    }
    catch (error) { if (!abort.signal.aborted) { setFailure({ message: errorMessage(error) }) } }
    finally { if (importRequest.current === abort) { importRequest.current = null } }
  }

  useEffect(() => {
    if (historyImport?.status !== 'success') { return }
    const timer = setTimeout(() => {
      setHistoryImport(current => current === historyImport ? null : current)
    }, 3000)
    return () => clearTimeout(timer)
  }, [historyImport])

  useEffect(() => {
    if (!authReady) { return }
    mounted.current = true
    lock.current = true
    setBusy(true)
    setResponding(false)
    titles.current.clear()
    generatedTitles.current.clear()
    firstReplyStart.current = null
    setPolicyView(null)
    setNextPage(null)
    setConversationList([])
    setConversationId('-1')
    setChatList([])
    setOperation(null)
    setOlderHistory(null)
    setFailure(null)
    removedDuringInit.current.clear()
    creation.current = null
    interaction.current = 0
    setHistoryImport(null)
    const abort = new AbortController()
    controller.current = abort
    let active = true
    const requests = titleRequests.current
    async function init() {
      try {
        let guestId: string | null = null
        let currentId: string | null = null
        const accountKey = `selected:${authKey}`
        const originalId = readHistoryState('guest')
        const pendingKey = `pending:${authKey}`
        if (signedIn && authKey && historyReturn === 'import') {
          const flowId = readHistoryState(pendingKey) || crypto.randomUUID()
          writeHistoryState(pendingKey, flowId)
          try {
            const result = await importGuestHistory(flowId, abort.signal)
            guestId = originalId
            currentId = result.current_id
            writeHistoryState('guest', null)
          }
          catch { if (active) { setHistoryImport({ status: 'error' }) } }
        }
        else if (signedIn && authKey && readHistoryState(pendingKey)) { setHistoryImport({ status: 'error' }) }
        if (!active) { return }
        if (historyReturn) {
          const url = new URL(window.location.href)
          url.searchParams.delete('guestHistory')
          url.searchParams.delete('loginComplete')
          window.history.replaceState(null, '', url)
          writeHistoryState('skip', null)
          if (historyReturn === 'skip') { writeHistoryState('guest', null) }
        }
        if (signedIn) {
          const saved = historyReturn ? null : readHistoryState(accountKey)
          const preferred = [guestId, currentId, saved]
          const tried = new Set(preferred)
          const revision = ++listRevision.current
          let restored = false
          function unlock() {
            if (!active || restored) { return }
            restored = true
            lock.current = false
            setBusy(false)
          }
          const preferredReady = openHistory(preferred, abort.signal).then(found => { if (found) { unlock() } })
          let offset: number | null = 0
          let loading = false
          async function loadPages() {
            if (loading) { return }
            loading = true
            try {
              do {
                if (!active || offset == null || revision !== listRevision.current) { return }
                const page = await fetchConversationPage(offset, true, abort.signal, 30)
                if (!active || revision !== listRevision.current) { return }
                setConversationList(list => {
                  const known = new Set(list.map(item => item.id))
                  return [...list, ...page.items.filter(row => !known.has(row.id) && !removedDuringInit.current.has(row.id)).map(row => ({ id: row.id, name: titles.current.get(row.id) || '未命名对话', inputs: null, introduction: '' }))]
                })
                await preferredReady
                if (!restored && interaction.current === 0) {
                  const candidates = page.items.filter(row => row.last_completed_at != null && !tried.has(row.id)).map(row => row.id)
                  candidates.forEach(id => tried.add(id))
                  if (await openHistory(candidates, abort.signal)) { unlock() }
                }
                offset = page.next_offset
              } while (!restored && interaction.current === 0 && offset != null)
              if (active && revision === listRevision.current) { setNextPage(offset == null ? null : () => loadPages) }
            } catch (error) {
              if (active && revision === listRevision.current) { setFailure({ message: errorMessage(error) }) }
            } finally { loading = false }
          }
          const results = await Promise.allSettled([preferredReady, loadPages()])
          if (!active) { return }
          if (!restored) { unlock() }
          const failed = results.find(result => result.status === 'rejected')
          if (failed?.status === 'rejected' && interaction.current === 0) { setFailure({ message: errorMessage(failed.reason) }) }
          return
        }
        await refreshList(abort.signal)
        if (historyReturn === 'cancel') {
          writeHistoryState('guest', null)
          if (originalId) { await openHistory([originalId], abort.signal) }
          else {
            const view = await fetchCurrentConversation(abort.signal)
            if (active && view?.turns.length) {
              setConversationId(view.conversation_id)
              setChatList(chatItems(view))
            }
          }
        }
      }
      catch (error) {
        if (active) { setFailure({ message: errorMessage(error) }) }
      }
      finally {
        if (active && interaction.current === 0) { lock.current = false; setBusy(false) }
      }
    }
    void init()
    return () => {
      abort.abort(); active = false; mounted.current = false; controller.current?.abort(); renderer.current?.cancel()
      importRequest.current?.abort()
      requests.forEach(request => request.abort()); requests.clear()
    }
  }, [authReady, signedIn, authKey])

  useEffect(() => {
    if (signedIn && authKey && !busy) { writeHistoryState(`selected:${authKey}`, conversationId === '-1' ? null : conversationId) }
  }, [signedIn, authKey, busy, conversationId])

  const conversationIds = conversationList.map(item => item.id).join(',')
  useEffect(() => {
    if (!historyOpen || !authReady) { return }
    const abort = new AbortController()
    const queue = conversationIds.split(',').filter(Boolean)
    // Bound concurrent reads and cancel on close, identity change, or deletion.
    async function worker() {
      while (queue.length && !abort.signal.aborted) {
        const id = queue.shift()!
        try {
          const message = await fetchConversationFirstMessage(id, abort.signal)
          if (abort.signal.aborted) { return }
          rememberTitle(id, message)
          const previousModelTitle = generatedTitles.current.has(id) ? titles.current.get(id) : undefined
          const title = await fetchModelConversationTitle(id, false, abort.signal)
          if (!abort.signal.aborted) {
            if (title) { applyModelTitle(id, title) }
            else if (!titleRequests.current.has(id) && titles.current.get(id) === previousModelTitle) { generatedTitles.current.delete(id); rememberTitle(id, message) }
          }
        }
        catch { /* Keep the generic title; selecting a conversation still retries its read. */ }
      }
    }
    void Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
    return () => abort.abort()
  }, [historyOpen, conversationIds, authReady, signedIn, authKey])

  useEffect(() => {
    if (!authReady || conversationId === '-1' || isResponding) { return }
    const abort = new AbortController()
    setReviewError('')
    fetchReviews(conversationId, abort.signal).then((reviews) => {
      if (!abort.signal.aborted) { setChatList(list => list.map(item => ({ ...item, userReview: reviews[item.id] }))) }
    }).catch(() => { if (!abort.signal.aborted) { setReviewError('历史评价暂时无法读取；已保存的评价不会因此删除。') } })
    return () => abort.abort()
  }, [conversationId, isResponding, busy, signedIn, authReady])

  const reviewContext = useRef({ chatList, conversationId })
  useLayoutEffect(() => {
    reviewContext.current = { chatList, conversationId }
  }, [chatList, conversationId])

  const review = useCallback(async (responseId: string, value: { score: number, comment: string }) => {
    const { chatList, conversationId: id } = reviewContext.current
    if (lock.current || !chatList.some(item => item.isAnswer && !item.fallback && item.id === responseId)) { throw new Error('请等待回答完成后再评价') }
    await saveReview(id, responseId, value)
    if (mounted.current && reviewContext.current.conversationId === id) { setChatList(list => list.map(item => item.id === responseId ? { ...item, userReview: value } : item)) }
  }, [])

  function start() {
    if (lock.current) { return false }
    interaction.current += 1
    lock.current = true
    setBusy(true)
    setFailure(null)
    controller.current = new AbortController()
    return true
  }
  function finish() {
    lock.current = false
    if (mounted.current) { setBusy(false); setResponding(false) }
  }

  async function loadOlderHistory() {
    if (!olderHistory || olderHistory.id !== conversationId || !start()) { return }
    try {
      const view = await fetchConversationLatest(conversationId, controller.current!.signal, olderHistory.before, 30)
      if (!mounted.current) { return }
      setChatList(list => [...chatItems(view), ...list])
      setOlderHistory(view.next_before == null ? null : { id: conversationId, before: view.next_before })
    }
    catch (error) { if (mounted.current) { setFailure({ message: errorMessage(error) }) } }
    finally { finish() }
  }

  async function selectConversation(id: string) {
    if (!start()) { return false }
    creation.current = null
    setOperation(null)
    try {
      if (id === '-1') { setConversationId('-1'); setPolicyView(null); setChatList([]); setOlderHistory(null); return true }
      const view = await fetchConversationLatest(id, controller.current!.signal, undefined, 8)
      if (mounted.current) { setConversationId(id); setPolicyView({ conversation_id: id, policy: view.policy }); setChatList(chatItems(view)); setOlderHistory(view.next_before == null ? null : { id, before: view.next_before }); rememberTitle(id, view.turns[0]?.user || ''); void updateModelTitle(id, false) }
      return true
    }
    catch (error) {
      if (mounted.current) {
        if (error instanceof ChatApiError && error.status === 404) {
          setConversationId('-1'); setChatList([])
          setConversationList(list => list.filter(item => item.id !== id))
        }
        setFailure({ message: errorMessage(error) })
      }
      return false
    }
    finally { finish() }
  }

  async function prepareConversation(temporary = false) {
    if (!temporary && conversationId !== '-1') { return conversationId }
    if (!start()) { return null }
    const abort = controller.current!
    if (creation.current?.temporary !== temporary) { creation.current = { requestId: crypto.randomUUID(), temporary } }
    try {
      const created = await createConversation(abort.signal, temporary, creation.current)
      if (!mounted.current || controller.current !== abort || abort.signal.aborted) { return null }
      creation.current = null
      if (temporary) {
        if (created.policy?.mode !== 'ephemeral') {
          setFailure({ message: '暂时无法开启临时对话，请稍后再试。' })
          return null
        }
        setOperation(null)
        setChatList([])
        setOlderHistory(null)
      }
      setConversationId(created.conversation_id)
      setPolicyView(created.policy ? { conversation_id: created.conversation_id, policy: created.policy } : null)
      if (!temporary) {
        setConversationList(list => [{ id: created.conversation_id, name: '新对话', inputs: null, introduction: '' }, ...list])
      }
      return created.conversation_id
    }
    catch (error) {
      if (mounted.current && controller.current === abort && !abort.signal.aborted) {
        if (error instanceof ChatApiError && error.status === 409) { creation.current = null }
        setFailure({ message: errorMessage(error) })
      }
      return null
    }
    finally { if (controller.current === abort) { finish() } }
  }

  async function send(message: string, retry?: Retry) {
    if (retry && (!authReady || retry.authKey !== authKey || retry.signedIn !== signedIn)) { return }
    if (!message.trim() || Array.from(message).length > 4000) {
      if (message.trim() && !lock.current) {
        const attemptId = crypto.randomUUID()
        const localTurn = failedTurn(attemptId, message, { delivered: false })
        setChatList(list => [...list, ...localTurn])
        setOperation({ id: attemptId, conversationId, kind: 'failed' })
        setFailure({ attemptId, message: '请输入 1–4000 字的消息', query: message, localTurn })
        return
      }
      setFailure({ message: '请输入 1–4000 字的消息', query: message })
      return
    }
    if (!start()) { return }
    firstReplyStart.current = conversationId === '-1' ? performance.now() : null
    setResponding(true)
    const abort = controller.current!
    const isActive = () => mounted.current && controller.current === abort && !abort.signal.aborted
    let streamRenderer: ReturnType<typeof createStreamRenderer> | null = null
    creation.current = null
    const committed = retry ? withoutTrailingFailure(chatList) : chatList
    const attemptId = crypto.randomUUID()
    const operation: Retry = retry ? { ...retry } : { requestId: attemptId, origin: conversationId, authKey, signedIn }
    let text = ''
    setOperation({ id: attemptId, conversationId, kind: 'sending' })
    cancelSend.current = () => {
      firstReplyStart.current = null
      abort.abort()
      streamRenderer?.cancel()
      controller.current = null
      renderer.current = null
      cancelSend.current = null
      setChatList(committed)
      setOperation({ id: attemptId, conversationId: id, kind: 'stopped', content: text })
      setFailure(null)
      finish()
    }
    let id = conversationId
    let responseId = operation.responseId
    let alreadyVisible = false
    let startedGeneration = false
    let reasoning = ''
    const pendingId = `pending-${Date.now()}`
    const waiting: ReplyWaiting = { startedAt: Date.now(), received: false, activity: 0 }
    let question: DebugChatItem = { id: `question-${pendingId}`, content: message, isAnswer: false, delivery: 'sending' }
    const renderPending = () => {
      if (isActive() && !alreadyVisible) { setChatList([...committed, question, { id: pendingId, content: text, reasoning, isAnswer: true, waiting: { ...waiting } }]) }
    }
    try {
      setChatList([...committed, question, { id: pendingId, content: '', isAnswer: true, waiting: { ...waiting } }])
      streamRenderer = createStreamRenderer((delta) => {
        text += delta
        renderPending()
      })
      renderer.current = streamRenderer
      startedGeneration = true
      const completed = await sendChatMessage(operation.origin, message, {
        onStart: (value, newId) => {
          if (!isActive()) { return }
          responseId = value
          // History refreshed before the first SSE header can already contain this reply.
          alreadyVisible = Boolean(retry) && committed.some(item => item.isAnswer && item.id === value)
          if (alreadyVisible) { setChatList(committed) }
          waiting.received = true
          question = { ...question, delivery: 'sent' }
          renderPending()
          if (newId) {
            id = newId
            setConversationId(id)
            setConversationList(list => list.some(item => item.id === id) ? list : [{ id, name: '新对话', inputs: null, introduction: '' }, ...list])
          }
        },
        onReasoningDelta: (delta) => {
          if (!isActive()) { return }
          reasoning += delta
          waiting.activity += 1
          renderPending()
        },
        onStage: ({ stage, redactedCount }) => {
          if (!isActive() || text) { return }
          waiting.stage = stage
          if (redactedCount !== undefined) { waiting.redactedCount = redactedCount }
          renderPending()
        },
        onDelta: (delta) => {
          if (isActive()) { streamRenderer?.push(delta) }
        },
      }, abort.signal, debugEnabled, operation)
      if (!isActive()) { return }
      await streamRenderer.finish()
      if (!isActive()) { return }
      if (alreadyVisible) { setOperation(null); return }
      setChatList([...committed, { ...question, id: `question-${completed.response_id}`, delivery: undefined }, {
        id: completed.response_id,
        content: text,
        reasoning,
        isAnswer: true,
        safetyLevel: completed.safety_level,
        suggestedQuestions: suggestedQuestions(completed.suggested_questions),
        debug: completed.debug,
      }])
      setPolicyView({ conversation_id: id, policy: completed.policy })
      setOperation({ id: attemptId, conversationId: id, kind: 'completed', content: text, responseId: completed.response_id, safetyLevel: completed.safety_level })
      if (!committed.some(item => !item.isAnswer && !item.isOpeningStatement)) { rememberTitle(id, message); void updateModelTitle(id, true) }
      onCompleted()
    }
    catch (error) {
      if (!isActive()) { return }
      firstReplyStart.current = null
      streamRenderer?.cancel()
      if (alreadyVisible) { setOperation(null); setChatList(committed); return }
      const expired = error instanceof ChatApiError && error.status === 404
      const conflict = error instanceof ChatApiError && error.status === 409 ? error : undefined
      if (id === '-1' && conflict?.conversationId) { id = conflict.conversationId; setConversationId(id) }
      const finalConflict = conflict && conflict.code !== 'request_in_progress'
      if (conflict?.code === 'request_in_progress') {
        const localTurn: DebugChatItem[] = [{ ...question, delivery: 'sent', localFailure: true }]
        setChatList([...committed, ...localTurn])
        setOperation(null)
        setFailure({ attemptId, query: message, conversationId: id === '-1' ? undefined : id,
          message: conflict.message, needsRecovery: true, localTurn, responseId, retry: { ...operation, responseId } })
        return
      }
      const fixedFallback = error instanceof ChatApiError ? error.fallback : undefined
      const failedId = responseId || (error instanceof ChatApiError ? error.responseId : undefined) || attemptId
      // Keep the user's words on screen and answer with a fixed reply: the backend's when sent, otherwise a local one.
      const localTurn = failedTurn(failedId, message, {
        delivered: failedId !== attemptId,
        fallback: fixedFallback,
        debug: error instanceof ChatApiError ? error.debug : undefined,
      })
      setChatList(expired ? localTurn : [...committed, ...localTurn])
      setOperation({ id: attemptId, conversationId: id, kind: 'failed', content: text })
      if (expired) {
        setConversationId('-1')
        setConversationList(list => list.filter(item => item.id !== id))
      }
      setFailure({
        attemptId,
        retry: expired || finalConflict || fixedFallback?.can_continue ? undefined : { ...operation, responseId },
        savedFailure: conflict?.code === 'request_failed',
        message: errorMessage(error),
        query: message,
        conversationId: expired || id === '-1' ? undefined : id,
        responseId: responseId || (error instanceof ChatApiError ? error.responseId : undefined),
        needsRecovery: startedGeneration && !expired && !(error instanceof ChatApiError
          && error.status === 503 && error.fallback?.can_continue === true),
        guard: error instanceof ChatApiError ? error.guard : undefined,
        debug: error instanceof ChatApiError ? error.debug : undefined,
        fallback: error instanceof ChatApiError ? error.fallback : undefined,
        localTurn,
      })
      if (!abort.signal.aborted && !conflict) {
        const status = error instanceof ChatApiError ? error.status : 0
        const code = error instanceof ChatApiError ? error.code : undefined
        const guard = error instanceof ChatApiError ? error.guard?.status : undefined
        void saveChatFailure({
          id: attemptId, conversationId: id === '-1' ? null : id,
          responseId: responseId || (error instanceof ChatApiError ? error.responseId : undefined) || null,
          question: message, stage: id === '-1' ? 'create_conversation' : 'generate_response',
          status, code: code || null,
          reason: [errorMessage(error), status ? `错误状态 ${status}` : '连接中断或网络不可用', code, guard ? `输出检查：${guard}` : null].filter(Boolean).join('；'),
        }).catch(() => {
          if (mounted.current) {
            setFailure(current => current?.attemptId === attemptId ? { ...current, message: `${current.message}（失败记录暂未保存）` } : current)
          }
        })
      }
    }
    finally {
      // A stopped request may settle after a new send has already started.
      if (controller.current === abort) {
        controller.current = null
        renderer.current = null
        cancelSend.current = null
        finish()
      }
    }
  }

  async function recover() {
    const failed = failure
    if (!failed || !start()) { return }
    const abort = controller.current!
    try {
      await refreshList(abort.signal)
      // Without a start event the current cookie may still point to a different conversation.
      const view = failed.conversationId ? await fetchConversation(failed.conversationId, abort.signal)
        : failed.query ? null : await fetchCurrentConversation(abort.signal)
      if (!mounted.current || controller.current !== abort || abort.signal.aborted) { return }
      const saved = failed.savedFailure || Boolean(failed.responseId && view?.turns.some(turn => turn.response_id === failed.responseId))
      // Server history is the source of truth; an unsaved failed turn stays visible only in its own conversation.
      const keepLocal = !saved && failed.localTurn && (!view || view.conversation_id === failed.conversationId)
      setConversationId(view?.conversation_id || '-1')
      setChatList([...(view ? chatItems(view) : []), ...(keepLocal ? failed.localTurn! : [])])
      setOlderHistory(null)
      if (view) {
        rememberTitle(view.conversation_id, view.turns[0]?.user || '')
        void updateModelTitle(view.conversation_id, view.turns.length === 1 && Boolean(failed.responseId) && view.turns[0].response_id === failed.responseId && view.turns[0].status !== 'failed')
      }
      if (failed.query && failed.retry && !saved) {
        setFailure({ ...failed, fallback: undefined, message: '尚未确认回复已保存。重试将沿用原请求编号。', needsRecovery: false })
      }
    }
    catch (error) {
      if (mounted.current && controller.current === abort && !abort.signal.aborted) {
        if (error instanceof ChatApiError && error.status === 404) {
          setConversationId('-1'); setChatList(failed.localTurn ?? [])
          setFailure({ message: error.message, query: failed.query, needsRecovery: false, localTurn: failed.localTurn })
        }
        else { setFailure({ ...failed, message: errorMessage(error), needsRecovery: true }) }
      }
    }
    finally { if (controller.current === abort) { finish() } }
  }

  async function remove(ids: string[] | null) {
    if (!start()) { return }
    const removed = new Set<string>()
    try {
      const targets = ids ?? (await fetchConversations(controller.current!.signal, signedIn)).map(row => row.id)
      for (const id of targets) {
        try { await deleteConversation(id) }
        catch (error) {
          if (!(error instanceof ChatApiError && error.status === 404)) { throw error }
        }
        removedDuringInit.current.add(id)
        removed.add(id)
        titles.current.delete(id); generatedTitles.current.delete(id)
        titleRequests.current.get(id)?.abort(); titleRequests.current.delete(id)
      }
    }
    catch (error) {
      if (mounted.current) { setFailure({ message: `部分删除未完成：${errorMessage(error)}` }) }
    }
    finally {
      if (mounted.current) {
        setConversationList(list => list.filter(item => !removed.has(item.id)))
        if (removed.has(conversationId)) { setConversationId('-1'); setChatList([]); setOperation(null) }
      }
      finish()
    }
  }

  return {
    operation,
    prepareConversation,
    debugEnabled,
    review,
    reviewError,
    conversationList,
    conversationId,
    nextPage,
    conversationPolicy,
    chatList,
    busy,
    isResponding,
    failure,
    send,
    selectConversation,
    hasOlderHistory: olderHistory?.id === conversationId,
    loadOlderHistory,
    historyImport,
    dismissHistoryImportError: () => setHistoryImport(current => current?.status === 'error' ? null : current),
    retryHistoryImport,
    recover,
    retry: () => { if (failure?.query && failure.retry && !failure.needsRecovery) { void send(failure.query, failure.retry) } },
    stop: () => cancelSend.current?.(),
    remove: (id: string) => remove([id]),
    clearAll: () => remove(null),
  }
}
