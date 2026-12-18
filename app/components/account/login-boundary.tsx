'use client'
import { useClerk, useSession } from '@clerk/nextjs'
import { useEffect, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { answerLoginTab, lockReason, loginTabsChannel, restoreLogin, retained } from '@/lib/auth/login-retention'

// How long a locked tab waits for another open tab of the same session to share its login.
const tabAnswerMs = 400

export default function LoginBoundary({ children }: { children: ReactNode }) {
  const { isLoaded, session } = useSession()
  const clerk = useClerk()
  const path = usePathname()
  const created = session?.createdAt.getTime()
  const [checked, setChecked] = useState<{ created: number, result: string }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!isLoaded || !created) {
      if (isLoaded) {
        setChecked(undefined)
        try {
          if (localStorage.getItem(retained)) { console.info('login_restore: signed_out_with_saved_choice') }
        }
        catch { /* Storage may be disabled. */ }
      }
      return
    }
    let channel: BroadcastChannel | undefined
    try { channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(loginTabsChannel) }
    catch { channel = undefined }
    let timer: ReturnType<typeof setTimeout> | undefined
    const lock = () => {
      console.info('login_restore', { result: 'locked', reason: lockReason(created) })
      setChecked({ created, result: 'locked' })
    }
    const check = () => {
      clearTimeout(timer)
      const completed = path === '/chat' && new URLSearchParams(location.search).get('loginComplete') === '1'
      const result = restoreLogin(created, completed)
      if (result === 'open') {
        setChecked({ created, result })
        // Lets tabs that are still locked on this session (e.g. after signing in again here) open.
        channel?.postMessage({ type: 'grant', created })
      }
      else if (result === 'locked' && channel && lockReason(created) !== 'expired') {
        setChecked({ created, result: 'waiting' })
        channel.postMessage({ type: 'request', created })
        timer = setTimeout(lock, tabAnswerMs)
      }
      else if (result === 'locked') { lock() }
      else { setChecked({ created, result }) }
    }
    const onMessage = (event: MessageEvent) => {
      const answer = answerLoginTab(event.data, created)
      if (answer === 'adopted') { check() }
      else if (answer) { channel?.postMessage(answer) }
    }
    channel?.addEventListener('message', onMessage)
    check()
    window.addEventListener('pageshow', check)
    window.addEventListener('storage', check)
    return () => {
      clearTimeout(timer)
      channel?.removeEventListener('message', onMessage)
      channel?.close()
      window.removeEventListener('pageshow', check)
      window.removeEventListener('storage', check)
    }
  }, [created, isLoaded, path])
  if (!isLoaded || (session && (!checked || checked.created !== created || checked.result === 'waiting'))) {
    return <span role='status' className='chat-account-loading'>
      <span aria-hidden='true' className='size-[18px] shrink-0 animate-spin rounded-full border-2 border-current border-b-transparent motion-reduce:animate-none' />
      <span className='sr-only'>正在确认登录状态</span>
    </span>
  }
  if (!session || checked?.result === 'open') { return children }
  return <section className='mx-auto max-w-sm p-6 text-sm leading-6 text-gray-800' aria-live='polite'>
    <p>{checked?.result === 'unavailable' ? '浏览器无法保存登录选项，请允许网站存储后重试。' : '此页面需要重新登录。继续会退出此浏览器其他标签页中的当前账号。'}</p>
    <button className='min-h-11 underline' onClick={async () => {
      try { await clerk.signOut({ redirectUrl: '/sign-in' }) }
      catch { setFailed(true) }
    }}>退出当前账号并重新登录</button>
    {failed && <p>退出未完成，请检查网络后重试。</p>}
  </section>
}
