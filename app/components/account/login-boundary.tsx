'use client'
import { useClerk, useSession } from '@clerk/nextjs'
import { useEffect, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { restoreLogin, retained } from '@/lib/auth/login-retention'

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
    const check = () => {
      const completed = path === '/chat' && new URLSearchParams(location.search).get('loginComplete') === '1'
      setChecked({ created, result: restoreLogin(created, completed) })
    }
    check()
    window.addEventListener('pageshow', check)
    window.addEventListener('storage', check)
    return () => {
      window.removeEventListener('pageshow', check)
      window.removeEventListener('storage', check)
    }
  }, [created, isLoaded, path])
  if (!isLoaded || (session && (!checked || checked.created !== created))) {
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
