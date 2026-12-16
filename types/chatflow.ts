/** Native contract: xiaoan/tech/chatflow/poc/API.md (Azure account mode). */
export type SafetyLevel = 'normal' | 'unclear' | 'immediate_danger' | 'self_harm'
export type GuardStatus = 'allow' | 'block' | 'inconclusive'
/** SSE `stage` values. Must never reveal topic, capsule or safety level. */
export type ReplyStage = 'understand' | 'protect' | 'prepare' | 'compose' | 'check'
export interface StageUpdate { stage: ReplyStage, redactedCount?: number }

export interface GuardDiagnostic {
  status: GuardStatus
  regenerated: boolean
  passed?: boolean
  warnings?: string[]
  character_count?: number
  length_limit?: number
  length_limit_enforced?: boolean
  question_count?: number
  list_item_count?: number
}

export interface ChatDebug {
  [key: string]: unknown
  models?: Record<string, string>
  redaction?: { redacted_text?: string, pii_tags?: { type: string, placeholder: string }[] }
  safety?: {
    decision?: string, level?: string, response_key?: string | null, suspected_crisis_type?: string | null,
    clarification_question?: string | null, bystander?: boolean, evidence?: string, reason?: string,
    fallback_reason?: string, supplied_context_turns?: number,
  }
  route?: {
    capsule_id?: string, capsule_title?: string, confidence?: number, method?: string, fallback_reason?: string,
    reason?: string, should_continue_active_capsule?: boolean, raw_candidate?: { capsule_id: string, confidence: number },
  }
  ground?: {
    loaded?: boolean, selected_branch_numbers?: number[], resolved_ground?: string[], warnings?: string[],
    entry_count?: number, node_count?: number, loading_reason?: string, selection_reason?: string,
  }
  state?: { has_previous_response_id?: boolean, previous_response_model?: string, active_capsule_id?: string, ttl_turns?: number }
  router_context?: { configured_turns?: number, supplied_completed_turns?: number }
  capsule_issues?: unknown[]
  output_guard?: GuardDiagnostic
  timings?: Record<string, number | null>
}

/** Client-only progress for the answer being generated; never persisted or exported. */
export interface ReplyWaiting {
  startedAt: number
  /** Backend sent `start`: the message reached the server. */
  received: boolean
  stage?: ReplyStage
  /** Exact number of redacted items reported by the backend; shown only when > 0. */
  redactedCount?: number
  /** Increments with each reasoning chunk; used only as a liveness pulse. */
  activity: number
}

export type DebugChatItem = import('./app').ChatItem & {
  historyTurn?: { id: string, number: number }
  reasoning?: string
  debug?: ChatDebug | null
  fallback?: import('../service').FixedFallback
  /** Question delivery shown under the user's bubble while a reply is pending or failed. */
  delivery?: 'sending' | 'sent' | 'unsent'
  waiting?: ReplyWaiting
  /** Failed turn shown locally; the server may not have saved it. */
  localFailure?: boolean
}

export interface ConversationSummary {
  id: string
  created_at: string | number
  last_completed_at?: number | null
  updated_at?: string | number
  expires_at?: string | null
}

export interface ConversationTurn {
  number?: number
  response_id?: string
  user: string
  assistant: string
  reasoning?: string
  suggested_questions?: string[]
  route_id: string
  safety_level: SafetyLevel | null
  status?: 'completed' | 'failed'
  fallback?: import('../service').FixedFallback
  debug?: ChatDebug | null
}

export interface ConversationView {
  conversation_id: string
  policy?: import('./privacy').ConversationPolicy | null
  turns: ConversationTurn[]
  next_after?: number | null
  next_before?: number | null
}

export interface CompletedResponse {
  policy?: import('./privacy').ConversationPolicy | null
  suggested_questions?: string[]
  conversation_id: string
  response_id: string
  safety_level: SafetyLevel
  debug?: ChatDebug
}
