import Main from '@/app/components'

export const dynamic = 'force-dynamic'
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ settings?: string | string[] }> }) {
  const { settings } = await searchParams
  const initialSettings = settings === 'memory' || settings === 'privacy' ? settings : undefined
  return <Main key={initialSettings} initialSettings={initialSettings} />
}
