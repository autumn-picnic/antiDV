import type { FixedFallback } from '../../service'
import approved from './fixed-fallback.generated.json'

/**
 * 前端兜底引用后端的已审固定支持文案，不在前端保存副本。
 * fixed-fallback.generated.json 由 scripts/sync-fixed-fallback.mjs 在构建前从后端仓库
 * tech/chatflow/poc/fixed-fallback.json 生成（不进 git）；读取失败时构建直接失败。
 * 只在后端没有返回 fallback 时使用（断网、创建会话失败、输入超长等），不发给模型，也不保存为完成回答。
 * 后端停用 fallback（enabled=false）时返回 undefined，前端只保留用户消息，不显示兜底回复。
 */
export function localFallback(): FixedFallback | undefined {
  if (!approved.enabled || !approved.message.trim()) { return undefined }
  return { kind: 'fixed_support', version: approved.version, message: approved.message, resource_url: 'https://xiaoan.app/resources', variant: 'neutral', can_continue: true }
}
