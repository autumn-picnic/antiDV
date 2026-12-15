import LoginBoundary from '@/app/components/account/login-boundary'
import Main from '@/app/components'

export const dynamic = 'force-dynamic'
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ settings?: string | string[], guestHistory?: string | string[] }> }) {
  const { settings, guestHistory } = await searchParams
  const initialSettings = settings === 'memory' || settings === 'privacy' ? settings : undefined
  const historyReturn = guestHistory === 'import' || guestHistory === 'skip' || guestHistory === 'cancel' ? guestHistory : undefined
  return <LoginBoundary><Main key={initialSettings} initialSettings={initialSettings} historyReturn={historyReturn} /></LoginBoundary>
}
