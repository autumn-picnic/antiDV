'use client'
import { useClerk, useUser } from '@clerk/nextjs'
import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { isFeedbackAdminEmail } from '@/lib/auth/policy'
import { signOutAndClear } from '@/app/components/quick-exit'

export default function AccountControls({ onOpenReading, onOpenPrivacy, onOpenMemory, onRegister, onMenuOpen, onImportGuestHistory }: { onOpenReading?: () => void, onImportGuestHistory?: () => void, onMenuOpen?: () => void, onOpenPrivacy: () => void, onOpenMemory: () => void, onRegister: () => void }) {
  const { user, isLoaded, isSignedIn } = useUser()
  const clerk = useClerk()
  const [showAccountInfo, setShowAccountInfo] = useState(false)
  const accountInfoId = useId()
  const loginEmail = user?.primaryEmailAddress?.emailAddress || user?.emailAddresses?.[0]?.emailAddress || ''
  const username = user?.username?.trim() || ''

  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) { menu.current.open = false }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  if (!isLoaded) {
    return <div className="chat-account-menu">
      <div className="chat-account-loading" role="status">
        <span aria-hidden="true" className="size-[18px] shrink-0 rounded-full border-2 border-current border-b-transparent motion-safe:animate-spin" />
        <span className="sr-only">正在确认登录状态</span>
      </div>
    </div>
  }

  return <details ref={menu} className="chat-account-menu" onToggle={event => { if (event.currentTarget.open) { onMenuOpen?.() } }} onKeyDown={event => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.currentTarget.open) {
      event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false
      event.currentTarget.querySelector('summary')?.focus()
    }
  }}>
    <summary aria-label="我的中心">
      {isSignedIn && user?.imageUrl
        ? <img src={user.imageUrl} alt="" width={32} height={32} />
        : <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>}
      <span>我的中心</span>
    </summary>
    <div className="chat-account-popover">
      <p className="break-all">{isSignedIn ? `已登录${username ? `：${username}` : ''}` : '正在以游客身份聊天'}</p>
      {!isSignedIn && <button type="button" onClick={() => {
        if (menu.current) { menu.current.open = false }
        onRegister()
      }}>注册 / 登录</button>}
      <button type="button" aria-haspopup="dialog" onClick={() => {
        if (menu.current) {
          menu.current.open = false
          menu.current.querySelector('summary')?.focus()
        }
        if (!isSignedIn) { return onRegister() }
        setShowAccountInfo(false)
        clerk.openUserProfile({ appearance: { variables: { colorPrimary: '#80583F' } } })
      }}>账号管理</button>
      {onOpenReading && <button type="button" aria-haspopup="dialog" onClick={() => {
        if (menu.current) {
          menu.current.open = false
          menu.current.querySelector('summary')?.focus()
        }
        onOpenReading()
      }}>聊天设置</button>}
      <button type="button" onClick={() => { if (menu.current) { menu.current.open = false }; onOpenPrivacy() }}>隐私与保存</button>
      {isSignedIn && <>
        <button type='button' aria-expanded={showAccountInfo} aria-controls={accountInfoId} onClick={() => setShowAccountInfo(!showAccountInfo)}>账号信息</button>
        {showAccountInfo && <div id={accountInfoId}>
          <dl className='space-y-1 px-3 pb-2 text-sm'>
            <div><dt className='text-[#80583F]'>登录邮箱</dt><dd className='break-all'>{loginEmail || '未绑定邮箱'}</dd></div>
            <div><dt className='text-[#80583F]'>用户名</dt><dd className='break-all'>{username || '未设置用户名'}</dd></div>
          </dl>
        </div>}
        <button type="button" onClick={() => { if (menu.current) { menu.current.open = false }; onOpenMemory() }}>记忆管理</button>
        {onImportGuestHistory && <button type="button" onClick={() => { if (menu.current) { menu.current.open = false }; onImportGuestHistory() }}>将本设备旧游客记录关联到账号</button>}
        {user?.publicMetadata.role === 'admin' && isFeedbackAdminEmail(user.primaryEmailAddress?.emailAddress, user.primaryEmailAddress?.verification?.status === 'verified') && <Link href="/feedback">反馈管理</Link>}
        <button type="button" onClick={signOutAndClear}>退出并清除此设备登录</button>
      </>}
    </div>
  </details>
}
