'use client'
import { useState } from 'react'
import { useUser } from '@clerk/nextjs'
import { useRouter } from 'next/navigation'
import AccountControls from './account-controls'
import GuestLoginPrompt from './guest-login-prompt'

export default function HomeAccountControls() {
  const { isLoaded, isSignedIn } = useUser()
  const router = useRouter()
  const [loginOpen, setLoginOpen] = useState(false)

  return (
    <div className='home-account-controls'>
      <AccountControls
        onRegister={() => setLoginOpen(true)}
        onImportGuestHistory={() => router.push('/chat?guestHistory=import')}
        onOpenMemory={() => router.push('/chat?settings=memory')}
        onOpenPrivacy={() => router.push('/chat?settings=privacy')}
      />
      {loginOpen && isLoaded && !isSignedIn && <GuestLoginPrompt conversationId='-1' onContinue={() => setLoginOpen(false)} />}
    </div>
  )
}
