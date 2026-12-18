import 'server-only'
import { feedbackDatabase } from './database'
import { consolidateFeedbackDebug } from './debug'
import { failureList } from './failure-repository'
import type { ExportScope, ReviewInput } from './validation'
import type { Actor } from '@/lib/auth/policy'
import { AccessError, assertAdmin } from '@/lib/auth/policy'

export async function saveReview(actor: Actor, review: ReviewInput) {
  // Ownership is checked in the write statement, never from client-supplied identity/chat text.
  const result = await feedbackDatabase().query(`
    INSERT INTO xiaoan_answer_feedback(response_id, clerk_user_id, score, comment)
    SELECT t.response_id, u.clerk_user_id, $4, $5
    FROM account_turns t JOIN account_conversations c ON c.id=t.conversation_id
    JOIN app_users u ON u.id=c.user_id
    WHERE c.id=$1 AND t.response_id=$2 AND u.clerk_user_id=$3 AND u.status='active'
    ON CONFLICT (response_id) DO UPDATE SET score=EXCLUDED.score, comment=EXCLUDED.comment, updated_at=now()
    WHERE xiaoan_answer_feedback.clerk_user_id=EXCLUDED.clerk_user_id
    RETURNING response_id AS "responseId", score, comment`, [review.conversationId, review.responseId, actor.userId, review.score, review.comment])
  if (!result.rows.length) { throw new AccessError(404, '回答不存在或不可访问') }
  return result.rows[0]
}

export async function ownReviews(actor: Actor, conversationId: string) {
  const result = await feedbackDatabase().query(`
    SELECT f.response_id AS "responseId", f.score, f.comment
    FROM xiaoan_answer_feedback f JOIN account_turns t ON t.response_id=f.response_id
    JOIN account_conversations c ON c.id=t.conversation_id JOIN app_users u ON u.id=c.user_id
    WHERE c.id=$1 AND u.clerk_user_id=$2 AND u.status='active' AND f.clerk_user_id=$2`, [conversationId, actor.userId])
  return result.rows
}

// A grant event and its consumed intent share the completion transaction's timestamp.
// The intent retains the decision time even after a later grant replaces ac.decided_at.
const grantedDuringCurrentPeriod = `(c.created_at>=extract(epoch from ac.decided_at) OR EXISTS (
  SELECT 1 FROM xiaoan_analysis_consent_events granted
  JOIN xiaoan_analysis_intents accepted ON accepted.consumed_by=granted.clerk_user_id
    AND accepted.consumed_at=granted.created_at AND accepted.granted
  WHERE granted.clerk_user_id=ac.clerk_user_id AND granted.action='grant'
    AND c.created_at>=extract(epoch from accepted.created_at)
    AND NOT EXISTS (SELECT 1 FROM xiaoan_analysis_consent_events withdrawn
      WHERE withdrawn.clerk_user_id=granted.clerk_user_id
        AND withdrawn.action='withdraw' AND withdrawn.id>granted.id)
    AND NOT EXISTS (SELECT 1 FROM xiaoan_analysis_intents declined
      WHERE declined.consumed_by=granted.clerk_user_id AND NOT declined.granted
        AND declined.created_at>=accepted.created_at
        AND declined.created_at<=ac.decided_at
        AND NOT EXISTS (SELECT 1 FROM xiaoan_analysis_intents newer
          JOIN xiaoan_analysis_consent_events saved ON saved.clerk_user_id=newer.consumed_by
            AND saved.created_at=newer.consumed_at AND saved.action='grant'
          WHERE newer.consumed_by=declined.consumed_by AND newer.granted
            AND newer.created_at>declined.created_at
            AND newer.consumed_at<declined.consumed_at))
))`
const normal = `(u.status='active' OR (c.user_id IS NULL AND c.expires_at>extract(epoch from now())))
  AND (
    EXISTS (SELECT 1 FROM xiaoan_analysis_consent ac
      WHERE ac.clerk_user_id=u.clerk_user_id AND ac.granted=true
        AND ${grantedDuringCurrentPeriod})
    OR EXISTS (SELECT 1 FROM xiaoan_conversation_analysis_consent cc
      JOIN xiaoan_analysis_consent ac ON ac.clerk_user_id=cc.clerk_user_id
      WHERE cc.conversation_id=c.id AND cc.granted=true AND ac.granted=true
        AND (c.user_id IS NULL OR u.clerk_user_id=cc.clerk_user_id))
  )`
// Frozen inventory of internal tests, never a grant for future conversations.
const historical = `EXISTS (SELECT 1 FROM xiaoan_prelaunch_feedback h
  WHERE h.conversation_id=c.id AND c.created_at<1795540356)`
// 2026-11-25 00:00:00 Asia/Hong_Kong, evaluated per turn for existing conversations.
const betaOwner = `(c.user_id IS NULL OR u.status='active')`
const betaTurn = `EXISTS (SELECT 1 FROM conversation_turn_retention r
  WHERE r.response_id=t.response_id AND r.completed_at>=1795536000)`
const visible = `((${normal}) OR ${historical} OR (${betaOwner} AND EXISTS (
  SELECT 1 FROM account_turns t WHERE t.conversation_id=c.id AND ${betaTurn})))`
const turnVisible = `((${normal}) OR (${betaOwner} AND ${betaTurn}) OR EXISTS (
  SELECT 1 FROM xiaoan_prelaunch_feedback h WHERE h.conversation_id=c.id
    AND c.created_at<1795540356 AND t.number<=h.max_turn_number))`

// Turn content is a json column. Cast it to jsonb once per row; OFFSET 0 keeps the planner
// from inlining the cast into every field reference, which would reparse the full turn each time.
const turnSource = `account_turns t JOIN account_conversations c ON c.id=t.conversation_id
  CROSS JOIN LATERAL (SELECT t.content::jsonb AS doc OFFSET 0) j
  LEFT JOIN app_users u ON u.id=c.user_id
  LEFT JOIN xiaoan_answer_feedback f ON f.response_id=t.response_id`
const turnColumns = `t.number, t.response_id AS "responseId",
  j.doc->>'user' AS question,
  COALESCE(j.doc->>'feedback_answer', j.doc->>'assistant') AS answer,
  j.doc->>'safety_level' AS "safetyLevel",
  (SELECT jsonb_object_agg(field.key, field.value)
   FROM jsonb_each(CASE WHEN jsonb_typeof(j.doc->'debug')='object' THEN j.doc->'debug' ELSE '{}'::jsonb END) AS field
   WHERE field.key IN (
     'timings', 'safety', 'route', 'ground', 'models', 'output_guard',
     'state', 'router_context', 'redaction', 'capsule_issues',
     'memory_advice', 'experimental_decision_providers', 'resource_boundaries',
     'memory_content', 'user_profile', 'answer_requests', 'memory',
     'diagnostics', 'error'
   )) AS debug,
  json_build_object(
    'started_at', j.doc->'request_context'->'started_at',
    'completed_at', j.doc->'request_context'->'completed_at'
  ) AS "requestContext",
  f.score, f.comment, f.updated_at AS "reviewedAt"`
function conversationList(filter: string) {
  return `SELECT c.id, u.clerk_user_id AS "userId", c.created_at AS "createdAt",
      count(t.response_id)::int AS "turnCount", count(f.response_id)::int AS "reviewCount"
    FROM account_conversations c LEFT JOIN app_users u ON u.id=c.user_id
    LEFT JOIN account_turns t ON t.conversation_id=c.id AND ${turnVisible}
    LEFT JOIN xiaoan_answer_feedback f ON f.response_id=t.response_id
    WHERE ${visible} ${filter}
    GROUP BY c.id, u.clerk_user_id ORDER BY c.created_at DESC, c.id`
}

type AdminView = { conversationId: string } | { users: true } | { userId?: string }

export async function adminConversations(actor: Actor, offset: number, view: AdminView = {}) {
  assertAdmin(actor)
  const client = await feedbackDatabase().connect()
  try {
    await client.query('BEGIN')
    // The audit is committed before returning transcripts and review diagnostics.
    const conversationId = 'conversationId' in view ? view.conversationId : undefined
    let result
    if (conversationId) {
      result = await client.query(`
          SELECT ${turnColumns}
          FROM ${turnSource}
          WHERE c.id=$1 AND ${visible} AND ${turnVisible}
          ORDER BY t.number LIMIT 51 OFFSET $2`, [conversationId, offset])
    }
    else if ('users' in view) {
      result = await client.query(`
          SELECT u.clerk_user_id AS "userId", count(*)::int AS "conversationCount"
          FROM account_conversations c LEFT JOIN app_users u ON u.id=c.user_id
          WHERE ${visible}
          GROUP BY u.clerk_user_id
          ORDER BY max(c.created_at) DESC, u.clerk_user_id LIMIT 51 OFFSET $1`, [offset])
    }
    else {
      const userId = 'userId' in view ? view.userId : undefined
      const userFilter = userId === undefined ? '' : 'AND u.clerk_user_id IS NOT DISTINCT FROM NULLIF($2, \'\')'
      result = await client.query(`${conversationList(userFilter)} LIMIT 51 OFFSET $1`,
        userId === undefined ? [offset] : [offset, userId])
    }
    await client.query('INSERT INTO xiaoan_admin_access(clerk_user_id, action, conversation_id) VALUES ($1,$2,$3)', [actor.userId, conversationId ? 'read_conversation' : 'list_conversations', conversationId || null])
    await client.query('COMMIT')
    return { items: result.rows.slice(0, 50), nextOffset: result.rows.length > 50 ? offset + 50 : null }
  }
  catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}

export type ExportEvent
  = { type: 'conversations', items: Record<string, unknown>[] }
    | { type: 'failures', items: Record<string, unknown>[] }
    | ({ type: 'turn' } & Record<string, unknown>)
    | { type: 'end' }

const exportTurnBatch = 200
const exportConversationChunk = 100

function exportFilter(scope: ExportScope): [string, unknown[]] {
  if (scope.scope === 'conversations') { return ['AND c.id = ANY($1::text[])', [scope.conversationIds]] }
  if (scope.scope === 'users') {
    const ids = scope.userIds.filter((id): id is string => id !== null)
    return ['AND (u.clerk_user_id = ANY($1::text[]) OR ($2::boolean AND u.clerk_user_id IS NULL))', [ids, scope.userIds.includes(null)]]
  }
  return ['', []]
}

/**
 * Whole-download export: the caller checks the admin once, the listing and its audit commit in
 * one transaction, then turns stream in keyset batches from one read-only snapshot. This replaces
 * one HTTP request (live Clerk checks plus its own audit transaction) per conversation page.
 */
export async function* adminExport(actor: Actor, scope: ExportScope): AsyncGenerator<ExportEvent> {
  assertAdmin(actor)
  const client = await feedbackDatabase().connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
    const [filter, values] = exportFilter(scope)
    const conversations = (await client.query(conversationList(filter), values)).rows
    const ids: string[] = conversations.map(row => row.id)
    // Same audit trail as paged reads (one listing entry, one entry per exported conversation),
    // committed before any transcript leaves the server.
    await client.query(`INSERT INTO xiaoan_admin_access(clerk_user_id, action, conversation_id)
      SELECT $1, 'list_conversations', NULL
      UNION ALL SELECT $1, 'read_conversation', id FROM unnest($2::text[]) AS id`, [actor.userId, ids])
    const failures = scope.scope === 'all' ? (await client.query(failureList)).rows : null
    if (failures) { await client.query('INSERT INTO xiaoan_failure_admin_access(clerk_user_id) VALUES ($1)', [actor.userId]) }
    await client.query('COMMIT')
    open = false
    yield { type: 'conversations', items: conversations }
    if (failures) { yield { type: 'failures', items: failures } }
    if (ids.length) {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      open = true
      // Chunks keep each visibility check to its own conversations; the keyset walks the turn primary key.
      for (let start = 0; start < ids.length; start += exportConversationChunk) {
        const chunk = ids.slice(start, start + exportConversationChunk)
        let after: [string, number] = ['', -1]
        while (true) {
          // Visibility is applied again, so consent withdrawn after the listing still hides turns.
          const rows = (await client.query(`
            SELECT t.conversation_id AS "conversationId", ${turnColumns}
            FROM ${turnSource}
            WHERE t.conversation_id = ANY($1::text[]) AND c.id = ANY($1::text[])
              AND (t.conversation_id, t.number) > ($2::text, $3::int)
              AND ${visible} AND ${turnVisible}
            ORDER BY t.conversation_id, t.number LIMIT ${exportTurnBatch}`, [chunk, ...after])).rows
          for (const row of rows) { yield { type: 'turn', ...row, debug: consolidateFeedbackDebug(row.debug) } }
          if (rows.length < exportTurnBatch) { break }
          const last = rows[rows.length - 1]
          after = [last.conversationId, last.number]
        }
      }
      await client.query('COMMIT')
      open = false
    }
    yield { type: 'end' }
  }
  finally {
    if (open) { await client.query('ROLLBACK').catch(() => {}) }
    client.release()
  }
}
