'use client'
import { useRef, useState } from 'react'
import useModalDialog from '@/hooks/use-modal-dialog'
import { quickEscape } from '@/app/components/quick-exit'

const questions = [
  ['我的聊天记录会被保存吗？', '游客对话靠本浏览器里的凭证找回，凭证有效期 7 天。登录后默认每轮保留 30 天，可在「我的中心-隐私与保存-聊天记录」改为 1 至 90 天，或选择「不保存新的聊天历史」：只临时使用上下文，闲置 24 小时后清除。'],
  ['AI 会看到我的真实信息吗？', '消息交给 AI 前，姓名、电话、证件号、地址、单位等会被替换成「已隐藏」。但识别服务要先收到原话，识别也不保证百分之百，所以请尽量不要写真实姓名、证件号、电话和详细住址。'],
  ['谁可能接触我的信息？', '小安依赖微软 Azure、Typesafe、Clerk、OpenAI 等服务运行，不用于广告画像。你授权团队分析后，团队可查看去标识化后的对话。能打开你设备或账号的人，也可能看到聊天记录。'],
  ['小安会记住什么？', '对话中的「笔记」随对话一起删除。登录后默认开启跨对话记忆，可在「我的中心-隐私与保存-记忆」关闭、清除、查看或导出。'],
  ['如何清除我的记录？', '在对话列表删除单个对话或「清空全部对话」。语音录音、留言和出错记录要在「我的中心-隐私与保存-数据与账号」单独删除。「快速离开」不会删除服务器上已保存的对话。'],
]

export default function PrivacySummary() {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useModalDialog(dialog, open)
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>隐私说明</button>
    {open && <dialog ref={dialog} aria-labelledby="privacy-summary-title" onCancel={() => setOpen(false)}
      className="m-auto max-h-[90dvh] w-[min(94vw,560px)] overflow-hidden rounded-2xl bg-[var(--color-bg)] text-left text-[var(--color-text)] shadow-xl backdrop:bg-black/30 open:flex open:flex-col">
      <div className="flex shrink-0 items-center justify-between px-5 py-3">
        <h2 id="privacy-summary-title" tabIndex={-1} data-modal-autofocus className="text-xl font-semibold outline-none">隐私说明</h2>
        <button type="button" className="min-h-11 rounded-full bg-[#ff7c4a] px-4 text-sm font-semibold text-black" onClick={quickEscape}>快速离开</button>
      </div>
      <dl tabIndex={0} className="overflow-y-auto overscroll-contain px-5 pb-2">
        {questions.map(([question, answer]) => <div key={question} className="mb-5 last:mb-0">
          <dt className="mb-1.5 flex items-baseline gap-2 text-base font-semibold leading-6 text-[var(--color-text)] before:size-1.5 before:shrink-0 before:-translate-y-0.5 before:rounded-full before:bg-[var(--color-coral)] before:content-['']">{question}</dt>
          <dd className="pl-3.5 text-sm leading-6 text-[var(--color-text-muted)]">{answer}</dd>
        </div>)}
      </dl>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] px-5 py-3 text-sm">
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">查看完整隐私说明<span className="sr-only">（新标签页打开）</span></a>
        <button type="button" className="min-h-11 rounded-full bg-[var(--color-text)] px-5 text-white" onClick={() => setOpen(false)}>我知道了</button>
      </div>
    </dialog>}
  </>
}
