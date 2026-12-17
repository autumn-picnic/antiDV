'use client'
import type { FC } from 'react'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useUser } from '@clerk/nextjs'
import useGuestLoginPrompt from '@/hooks/use-guest-login-prompt'
import GuestLoginPrompt from '@/app/components/account/guest-login-prompt'
import AnalysisConsentCompletion from '@/app/components/account/analysis-consent-completion'
import StreamdownMarkdown from '@/app/components/base/streamdown-markdown'
import Sidebar from '@/app/components/sidebar'
import Header from '@/app/components/header'
import ReadingSettings, { useReadingSettings } from '@/app/components/chat/reading-settings'
import ChatDrawer from '@/app/components/chat/drawer'
import Chat from '@/app/components/chat'
import ResourcePanel from '@/app/components/resource-panel'
import useChatflow from '@/hooks/use-chatflow'
import AccountControls from '@/app/components/account/account-controls'
import PrivacyControls from '@/app/components/privacy/privacy-controls'
import MemoryManager from '@/app/components/memory/memory-manager'
import { isFeedbackAdminEmail } from '@/lib/auth/policy'
import DebugPanel, { GuardSummary } from '@/app/components/chat/debug-panel'
import { setLocaleOnClient } from '@/i18n/client'
import { APP_INFO } from '@/config'
import '@/app/styles/figma-chat.css'
import '@/app/styles/chat-redesign.css'
import '@/app/styles/chat-approved-layout.css'

export interface IMainProps { params?: unknown, initialSettings?: 'memory' | 'privacy', historyReturn?: 'import' | 'skip' | 'cancel' }

const ChatPage: FC<IMainProps> = ({ initialSettings, historyReturn }) => {
  const { user, isLoaded, isSignedIn } = useUser()
  const automaticDebug = Boolean(isSignedIn && isFeedbackAdminEmail(user?.primaryEmailAddress?.emailAddress, user?.primaryEmailAddress?.verification?.status === 'verified'))
  const guestPrompt = useGuestLoginPrompt(Boolean(isSignedIn))
  const [drawer, setDrawer] = useState<'history' | 'resources' | 'reading' | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [composerTarget, setComposerTarget] = useState<HTMLDivElement | null>(null)
  const { operation, prepareConversation, nextPage, conversationList, conversationId: currConversationId, conversationPolicy, chatList, busy, isResponding, failure, send: handleSend, selectConversation, remove: handleDeleteConversation, clearAll: handleClearAll, recover, retry, stop, review, reviewError, debugEnabled, historyImport, dismissHistoryImportError, retryHistoryImport, hasOlderHistory, loadOlderHistory } = useChatflow({ authReady: isLoaded, signedIn: Boolean(isSignedIn), debug: automaticDebug, onCompleted: guestPrompt.completed, historyOpen: drawer === 'history', authKey: user?.id, historyReturn })
  const [temporaryNoticeId, setTemporaryNoticeId] = useState<string | null>(null)
  useEffect(() => {
    if (!temporaryNoticeId) { return }
    const timer = window.setTimeout(() => setTemporaryNoticeId(null), 10000)
    return () => window.clearTimeout(timer)
  }, [temporaryNoticeId])
  const conversationName = conversationList.find(item => item.id === currConversationId)?.name || '和小安聊聊'
  const chatListDomRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLElement>(null)
  const previousChat = useRef<{ id: string, first?: string, last?: string, attempt?: string, height: number, anchor: number } | null>(null)
  const reading = useReadingSettings()
  const { fontSize, lineHeight } = reading.preferences
  const [announcement, setAnnouncement] = useState('')
  const [fullAnnouncement, setFullAnnouncement] = useState('')
  const notified = useRef('')

  useEffect(() => { if (contentRef.current) { contentRef.current.inert = drawer !== null } }, [drawer])
  useEffect(() => { setDrawer(null) }, [isSignedIn, user?.id])

  useEffect(() => {
    document.title = APP_INFO.title
    setLocaleOnClient(APP_INFO.default_language, true)
  }, [])

  const first = chatList[0]?.id
  const last = chatList.at(-1)?.id
  const attempt = operation?.kind === 'stopped' ? undefined : operation?.id
  useLayoutEffect(() => {
    const element = scrollRef.current
    const content = chatListDomRef.current
    if (!element || !content) { return }
    const previous = previousChat.current
    const question = content.querySelector<HTMLElement>('#chat-content > [data-question]:nth-last-child(2)')
    if (!question || !attempt) {
      content.style.minHeight = ''
      if (!content.querySelector('#chat-content > article')) { previousChat.current = null; return }
    }

    // Leave room for the reply even while only the waiting indicator is visible.
    let anchor = 0
    if (question && attempt) {
      const rect = question.getBoundingClientRect()
      const top = rect.top - content.getBoundingClientRect().top
      // For very long questions keep the end of the question and the reply in view.
      anchor = Math.max(0, top - 16, top + rect.height - element.clientHeight * 0.4)
      content.style.minHeight = `calc(100% + ${anchor}px)`
    }
    if (attempt && question) {
      if (previous?.attempt !== attempt || Math.abs(element.scrollTop - previous.anchor) < 2) {
        element.scrollTop = anchor
      }
      else if (previous.first !== first && previous.last === last) {
        element.scrollTop += anchor - previous.anchor
      }
    }
    else if (!previous || previous.id !== currConversationId) {
      element.scrollTop = element.scrollHeight
    }
    else if (previous.last === last && previous.first !== first) {
      element.scrollTop += element.scrollHeight - previous.height
    }
    previousChat.current = { id: currConversationId, first, last, attempt, anchor, height: element.scrollHeight }
  }, [first, last, currConversationId, attempt, fontSize, lineHeight])

  useEffect(() => {
    if (!operation) { setFullAnnouncement(''); return }
    const key = `${operation.id}:${operation.kind}`
    if (notified.current === key && operation.kind !== 'failed') { return }
    notified.current = key
    if (operation.kind === 'sending') {
      setFullAnnouncement('')
      setAnnouncement('消息已发送，小安正在回复。')
    }
    if (operation.kind === 'completed') {
      setAnnouncement('小安已回复。')
      setFullAnnouncement('')
    }
    if (operation.kind === 'stopped') { setAnnouncement('已停止回复，已生成的内容仍可阅读。') }
    if (operation.kind === 'failed') {
      // Every failed turn now keeps the user's message and shows a fixed reply with resources.
      setAnnouncement('小安暂时无法完成回复，你的消息仍在对话中，已显示固定支持信息和求助资源。')
      setFullAnnouncement('')
    }
  }, [operation, failure?.fallback])

  useEffect(() => {
    setPrivacyOpen(isLoaded && initialSettings === 'privacy')
    setMemoryOpen(isLoaded && isSignedIn && initialSettings === 'memory')
  }, [initialSettings, isLoaded, isSignedIn])

  const openPrivacy = async () => {
    if (busy || !isLoaded || failure?.needsRecovery) { return }
    if (!await prepareConversation()) { return }
    setDrawer(null)
    setPrivacyOpen(true)
  }

  const handleConversationIdChange = async (id: string, temporary = false) => {
    if (busy) { return }
    setPrivacyOpen(false)
    setMemoryOpen(false)
    const selected = temporary ? await prepareConversation(true) : await selectConversation(id)
    if (!selected) { return }
    setTemporaryNoticeId(typeof selected === 'string' ? selected : null)
    setDrawer(null)
    setFullAnnouncement('')
    setAnnouncement(id === '-1' ? '已建立新对话。' : `已切换到${conversationList.find(item => item.id === id)?.name || '历史对话'}。`)
    requestAnimationFrame(() => {
      document.getElementById(id === '-1' ? 'chat-input' : 'conversation-title')?.focus()
    })
  }
  const checkCanSend = () => !busy && !failure?.needsRecovery
  const accumulatedAIText = useMemo(() => chatList.filter(item => item.isAnswer && !item.fallback).map(item => item.content).join(' '), [chatList])

  return (
    <div className='figma-chat-shell' style={{ '--chat-font-size': `${Number(fontSize) / 16}rem`, '--chat-line-height': lineHeight } as React.CSSProperties}>
      <div className="chat-skip-links"><a href="#chat-content">跳到对话内容</a><a href="#chat-input">跳到输入框</a></div>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only"><span key={`${operation?.id}:${operation?.kind}:${announcement}`}>{announcement}</span></div>
      <div aria-live="polite" aria-atomic="true" className="sr-only">{fullAnnouncement}</div>
      <Header
        title={APP_INFO.title}
        isSidebarOpen={drawer === 'history'}
        isResourceOpen={drawer === 'resources'}
        onShowSideBar={() => setDrawer(value => value === 'history' ? null : 'history')}
        onShowResourcePanel={() => setDrawer(value => value === 'resources' ? null : 'resources')}
        onCreateNewChat={temporary => void handleConversationIdChange('-1', temporary)}
        hasSetInputs
        accountControls={<AccountControls onOpenReading={() => setDrawer('reading')} onImportGuestHistory={() => void retryHistoryImport(false)} onMenuOpen={() => setDrawer(null)} onRegister={guestPrompt.open} onOpenPrivacy={() => { setMemoryOpen(false); void openPrivacy() }} />}

      />
      {temporaryNoticeId === currConversationId && <div className="chat-temporary-banner" role="status">这是临时对话，你可以慢慢说。小安不会把这次聊天的内容加入长期记忆。</div>}
      {isLoaded && isSignedIn && <AnalysisConsentCompletion key={user?.id} />}
      {historyImport && <div role='status' className='flex flex-wrap items-center gap-2 px-4 py-2 text-sm'>
        <span>{historyImport.status === 'loading' ? '正在恢复聊天记录…' : historyImport.status === 'error' ? '游客聊天暂未导入' : historyImport.count ? `已导入 ${historyImport.count} 段游客聊天` : '此浏览器没有可导入的游客聊天'}</span>
        {historyImport.status === 'error' && <>
          <button type='button' className='min-h-11 min-w-11 underline' onClick={() => void retryHistoryImport()}>重试</button>
          <button type='button' className='min-h-11 min-w-11 underline' onClick={dismissHistoryImportError}>关闭</button>
        </>}
      </div>}
      {memoryOpen && isSignedIn && <MemoryManager key={currConversationId} conversationId={currConversationId} conversationName={conversationName} disabled={busy || isResponding || Boolean(failure?.needsRecovery)} onClose={() => setMemoryOpen(false)} onSend={text => { setMemoryOpen(false); void handleSend(text) }} />}
      {guestPrompt.visible && isLoaded && <GuestLoginPrompt onContinue={guestPrompt.dismiss} conversationId={currConversationId} />}
      <div ref={contentRef} className="flex min-h-0 flex-1 overflow-hidden">
        {/* main + resource panel */}
        <div className='flex min-w-0 flex-1 overflow-hidden'>
          <div className="chat-center-column">
          <main ref={scrollRef} className='chat-scroll-area flex min-w-0 flex-1 flex-col overflow-y-auto'
            style={{ scrollPaddingBottom: 24 }}>

            <h1 id="conversation-title" tabIndex={-1} className="sr-only">{conversationName}</h1>
            <div className='chat-content-container relative grow w-full max-w-[900px] px-4 pt-8 mx-auto mb-3.5' style={{ paddingBottom: 24 }} ref={chatListDomRef}>
              {hasOlderHistory && <div className='flex justify-center p-2'>
                <button type='button' disabled={busy} className='min-h-11 px-3 text-sm underline disabled:opacity-60' onClick={() => void loadOlderHistory()}>加载更早的聊天记录</button>
              </div>}
              <Chat
                composerTarget={composerTarget}
                speechResetKey={`${currConversationId}:${isSignedIn ? 'account' : 'guest'}`}
                chatList={chatList}
                debugEnabled={debugEnabled}
                onSend={handleSend}
                onReview={review}
                isResponding={isResponding}
                onStop={stop}
                disabled={busy || Boolean(failure?.needsRecovery)}
                checkCanSend={checkCanSend}
                privacyControls={<PrivacyControls
                  key={isSignedIn ? 'account' : 'guest'}
                  open={privacyOpen}
                  onOpenChange={setPrivacyOpen}
                  onOpenMemory={() => { setPrivacyOpen(false); setMemoryOpen(true) }}
                  conversationId={currConversationId}
                  initialPolicy={conversationPolicy}
                  signedIn={Boolean(isSignedIn)}
                  authReady={isLoaded}
                  busy={busy || Boolean(failure?.needsRecovery)}
                  completedId={chatList.filter(item => item.isAnswer && !item.fallback).at(-1)?.id}
                  refreshConversation={async () => { await selectConversation(currConversationId) }}
                />}
              />
              {(operation?.kind === 'stopped' || (operation?.kind === 'failed' && !failure?.fallback)) && operation.content && (
                <article id="interrupted-answer" tabIndex={-1} aria-label="小安未完成的回答" className="chat-answer-bubble p-4">
                  <h2>小安未完成的回答</h2><StreamdownMarkdown content={operation.content} />
                  <p>此回答未完成，仅供核对。</p>
                </article>
              )}

              {failure && (!failure.fallback || failure.needsRecovery) && (
                <div role='alert' className='my-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-gray-800'>
                  <p>{failure.fallback ? '请先刷新会话记录，确认这次回复是否已保存。' : failure.message}</p>
                  {debugEnabled && !failure.fallback && failure.debug && <DebugPanel debug={failure.debug} />}
                  {debugEnabled && failure.guard && <p className="mt-2"><GuardSummary guard={failure.guard} /></p>}
                  <button type='button' disabled={busy} onClick={() => void recover()} className='mr-4 mt-2 underline'>刷新会话记录</button>
                  {failure.query && !failure.needsRecovery && <button type='button' disabled={busy} onClick={retry} className='mt-2 underline'>重试这条消息</button>}
                </div>
              )}
              {reviewError && <p role='alert' className='my-3 text-sm text-amber-800'>{reviewError}</p>}
            </div>
          </main>
          <div className="chat-composer-slot" ref={setComposerTarget} />
          </div>
        </div>
      </div>
      {drawer === 'reading' && <ChatDrawer id="chat-reading-drawer" label="聊天设置" side="right" onClose={() => setDrawer(null)}>
        <ReadingSettings {...reading} />
      </ChatDrawer>}
      {drawer === 'history' && <ChatDrawer id="chat-history-drawer" label="历史对话" side="left" onClose={() => setDrawer(null)}>
        <Sidebar loadMore={nextPage} list={conversationList} currentId={currConversationId} onCurrentIdChange={handleConversationIdChange}
          onDeleteConversation={handleDeleteConversation} onClearAll={handleClearAll} disabled={busy}
          copyRight={APP_INFO.copyright || APP_INFO.title} />
      </ChatDrawer>}
      {drawer === 'resources' && <ChatDrawer id="chat-resources-drawer" label="支持资源" side="right" onClose={() => setDrawer(null)}>
        <ResourcePanel accumulatedAIText={accumulatedAIText} />
      </ChatDrawer>}

    </div>
  )
}

export default function Main(props: IMainProps) {
  const { user } = useUser()
  return <ChatPage key={user?.id || 'guest'} {...props} />
}
