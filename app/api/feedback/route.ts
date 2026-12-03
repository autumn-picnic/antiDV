import type { NextRequest } from 'next/server'
import { clerkClient } from '@clerk/nextjs/server'
import { requireActor } from '@/lib/auth/server'
import { accessResponse } from '@/lib/auth/policy'
import { consolidateFeedbackDebug } from '@/lib/feedback/debug'
import { adminConversations } from '@/lib/feedback/repository'
import { pageOffset, validateId } from '@/lib/feedback/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function readDisplayNames(userIds: string[]) {
  const names = new Map<string, string>()
  if (!userIds.length) { return names }
  try {
    const clerk = await clerkClient()
    const { data: users } = await clerk.users.getUserList({ userId: userIds, limit: userIds.length })
    for (const user of users) {
      const savedNickname = user.unsafeMetadata.xiaoanNickname
      const nickname = typeof savedNickname === 'string' ? savedNickname.trim().slice(0, 40) : ''
      const displayName = user.username?.trim() || nickname
      if (displayName) { names.set(user.id, displayName) }
    }
  }
  catch {
    console.warn('Could not load Clerk display names for the feedback user list')
  }
  return names
}

export async function GET(request: NextRequest) {
  try {
    const actor = await requireActor(true)
    const params = request.nextUrl.searchParams
    const id = params.get('conversationId')
    const userId = params.get('userId')
    const view = id !== null
      ? { conversationId: validateId(id) }
      : params.get('view') === 'users'
        ? { users: true as const }
        : { userId: userId ? validateId(userId) : userId ?? undefined }
    const data = await adminConversations(actor, pageOffset(params.get('offset')), view)
    const headers = { 'Cache-Control': 'no-store' }
    if ('conversationId' in view) {
      const items = data.items.map(turn => ({ ...turn, debug: consolidateFeedbackDebug(turn.debug) }))
      return Response.json({ ...data, items }, { headers })
    }
    if (view.users) {
      const groups: { userId: string | null, conversationCount: number }[] = data.items
      const names = await readDisplayNames(groups.flatMap(group => group.userId ? [group.userId] : []))
      const items = groups.map(group => ({
        ...group,
        displayName: group.userId ? names.get(group.userId) ?? null : null,
      }))
      return Response.json({ ...data, items }, { headers })
    }
    return Response.json(data, { headers })
  }
  catch (error) { return accessResponse(error) }
}
// The old client-supplied transcript write endpoint is intentionally retired.
