'use client'
import { useRef, useState } from 'react'
import useModalDialog from '@/hooks/use-modal-dialog'
import { quickEscape } from '@/app/components/quick-exit'

const questions = [
  ['我的聊天记录会被保存吗？', '你可以在「我的中心」里的「隐私与保存」选择保存期限。选择「不保存新的聊天历史」后，新对话内容仅临时保留，闲置 24 小时后清除。已有记录仍按原期限保存。'],
  ['谁可以看到我的聊天内容？', '能打开你当前会话的人可能看到聊天记录。你授权团队分析后，指定管理员可在后台查看授权范围内的对话。你可以在「隐私与保存」撤回授权。'],
  ['我的资料会被如何使用？', '小安会根据对话和你允许保存的个人信息提供回答。提交转写的录音和文字会单独保存，指定反馈管理员可查看和回放，目前不会自动到期。'],
  ['如何清除我的聊天记录？', '打开「历史对话」，点击对应对话旁的垃圾桶图标，再确认删除。要清除当前对话，也可以在「隐私与保存」选择不保存新历史，勾选同时删除已有历史与临时上下文，再保存设置。'],
]

export default function PrivacySummary() {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useModalDialog(dialog, open)
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>隐私规则</button>
    {open && <dialog ref={dialog} aria-labelledby="privacy-summary-title" onCancel={() => setOpen(false)}
      className="m-auto max-h-[90dvh] w-[min(94vw,560px)] overflow-hidden rounded-2xl bg-[var(--color-bg)] text-left text-[var(--color-text)] shadow-xl backdrop:bg-black/30 open:flex open:flex-col">
      <div className="flex shrink-0 items-center justify-between px-5 py-3">
        <h2 id="privacy-summary-title" tabIndex={-1} data-modal-autofocus className="text-xl font-semibold outline-none">隐私规则</h2>
        <button type="button" className="min-h-11 rounded-full bg-[#ff7c4a] px-4 text-sm font-semibold text-black" onClick={quickEscape}>快速离开</button>
      </div>
      <dl tabIndex={0} className="overflow-y-auto overscroll-contain px-5 pb-2 text-sm leading-6">
        {questions.map(([question, answer]) => <div key={question} className="mb-4 last:mb-0">
          <dt className="mb-1 text-base font-semibold">{question}</dt>
          <dd>{answer}</dd>
        </div>)}
      </dl>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] px-5 py-3 text-sm">
        <a href="/privacy" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">查看完整隐私规则<span className="sr-only">（新标签页打开）</span></a>
        <button type="button" className="min-h-11 rounded-full bg-[var(--color-text)] px-5 text-white" onClick={() => setOpen(false)}>我知道了</button>
      </div>
    </dialog>}
  </>
}
