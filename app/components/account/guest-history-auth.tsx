'use client'
import { SignIn, SignUp } from '@clerk/nextjs'
import { useEffect, useState } from 'react'
import { guestHistoryReturn, readHistoryState, writeHistoryState } from '@/lib/auth/guest-history'

export default function GuestHistoryAuth({ signUp = false }: { signUp?: boolean }) {
  const [skip, setSkip] = useState(false)
  useEffect(() => { setSkip(readHistoryState('skip') === '1') }, [])
  const redirectUrl = `${guestHistoryReturn}${skip ? 'skip' : 'import'}`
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
      <a href={`${guestHistoryReturn}cancel`} className='inline-flex min-h-11 items-center underline'>返回聊天</a>
    </div>
    {signUp
      ? <SignUp forceRedirectUrl={redirectUrl} signInForceRedirectUrl={redirectUrl} />
      : <SignIn forceRedirectUrl={redirectUrl} signUpForceRedirectUrl={redirectUrl} />}
  </>
}
