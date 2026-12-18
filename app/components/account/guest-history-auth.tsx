'use client'
import { SignIn, SignUp, useSession } from '@clerk/nextjs'
import { useEffect, useState } from 'react'
import { guestHistoryReturn, readHistoryState, writeHistoryState } from '@/lib/auth/guest-history'
import { beginLogin, readLoginChoice } from '@/lib/auth/login-retention'

export default function GuestHistoryAuth({ signUp = false }: { signUp?: boolean }) {
  const { isLoaded, isSignedIn } = useSession()
  // null until the earlier choice is restored, so a remount never overwrites it with false.
  const [remember, setRemember] = useState<boolean | null>(null)
  const [available, setAvailable] = useState(true)
  useEffect(() => { setRemember(readLoginChoice()) }, [])
  useEffect(() => {
    if (remember !== null && isLoaded && !isSignedIn) { setAvailable(beginLogin(remember)) }
  }, [isLoaded, isSignedIn, remember])
  const [skip, setSkip] = useState(false)
  useEffect(() => { setSkip(readHistoryState('skip') === '1') }, [])
  const redirectUrl = `${guestHistoryReturn}${skip ? 'skip' : 'import'}&loginComplete=1`
  return <>
    <div className='max-w-sm text-sm text-gray-700'>
      <p>登录或注册后，此浏览器中仍可保存的游客聊天会加入你的账号。</p>
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={skip} onChange={(event) => {
          setSkip(event.target.checked)
          writeHistoryState('skip', event.target.checked ? '1' : null)
        }} />
        这次不导入
      </label>
      <label className='flex min-h-11 items-center gap-2'>
        <input type='checkbox' checked={remember === true} aria-describedby='remember-warning'
          onChange={event => setRemember(event.target.checked)} />
        在此设备上保持登录（最长 7 天）
      </label>
      <p id='remember-warning' className='leading-6'>请勿在公共或共用设备上勾选，他人可能看到你的聊天记录。浏览器可能恢复已关闭的标签页，使用后请主动退出登录。</p>
      {!available && <p role='alert'>请允许浏览器存储后再登录。</p>}
      <a href={`${guestHistoryReturn}cancel`} className='inline-flex min-h-11 items-center underline'>返回聊天</a>
    </div>
    {available && (signUp
      ? <SignUp forceRedirectUrl={redirectUrl} signInForceRedirectUrl={redirectUrl} />
      : <SignIn forceRedirectUrl={redirectUrl} signUpForceRedirectUrl={redirectUrl} />)}
  </>
}
