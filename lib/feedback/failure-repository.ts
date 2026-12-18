import 'server-only'
import { feedbackDatabase } from './database'
import type { FailureInput } from './failure-validation'
import type { Actor } from '@/lib/auth/policy'
import { assertAdmin } from '@/lib/auth/policy'

export async function saveFailure(actor: Actor | null, failure: FailureInput, guestHash: string | null = null) {
  await feedbackDatabase().query(`
    INSERT INTO xiaoan_chat_failures(id, clerk_user_id, conversation_id, response_id, question, stage, status, reason, code, guest_hash, expires_at, owned_conversation_id)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now() + interval '14 days', (
      SELECT c.id FROM account_conversations c LEFT JOIN app_users u ON u.id=c.user_id
      WHERE c.id=$3 AND (($2 IS NOT NULL AND u.clerk_user_id=$2 AND u.status='active')
        OR ($2 IS NULL AND c.user_id IS NULL AND c.guest_hash=$10 AND c.expires_at>extract(epoch from now())))
    )
    ON CONFLICT (id) DO NOTHING`, [failure.id, actor?.userId ?? null, failure.conversationId, failure.responseId,
    '[未生成去标识化文本]', failure.stage, failure.status, '请求未完成', failure.code, actor ? null : guestHash])
}

export async function deleteConversationFailures(conversationId: string, clerkUserId: string | null, guestHash: string | null) {
  if (!clerkUserId && !guestHash) { return }
  await feedbackDatabase().query(`DELETE FROM xiaoan_chat_failures
    WHERE conversation_id = $1 AND (clerk_user_id = $2 OR (clerk_user_id IS NULL AND guest_hash = $3))`,
    [conversationId, clerkUserId, guestHash])
}

// Shared by paged listing and the batched export; question/reason stay masked.
export const failureList = `SELECT f.id, NULL::text AS "userId", NULL::text AS "conversationId", NULL::text AS "responseId",
    '[未生成去标识化文本]' AS question, f.stage, f.status,
    '请求未完成' AS comment, f.code, f.created_at AS "createdAt"
  FROM xiaoan_chat_failures f
  WHERE f.expires_at>statement_timestamp()
    AND f.created_at>statement_timestamp() - interval '14 days' ORDER BY f.created_at DESC, f.id DESC`

export async function listFailures(actor: Actor, offset: number) {
  assertAdmin(actor)
  const client = await feedbackDatabase().connect()
  try {
    await client.query('BEGIN')
    const result = await client.query(`${failureList} LIMIT 51 OFFSET $1`, [offset])
    await client.query('INSERT INTO xiaoan_failure_admin_access(clerk_user_id) VALUES ($1)', [actor.userId])
    await client.query('COMMIT')
    return { items: result.rows.slice(0, 50), nextOffset: result.rows.length > 50 ? offset + 50 : null }
  }
  catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}
