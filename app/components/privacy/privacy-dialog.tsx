import React, { useRef, useState } from 'react'
import useModalDialog from '@/hooks/use-modal-dialog'
import { quickEscape } from '@/app/components/quick-exit'
import { buttonClass } from './privacy-form-styles'

export type PrivacyTab = 'history' | 'memory' | 'personal' | 'data'

export default function PrivacyDialog({ children, onClose, saving }: { children: React.ReactNode, onClose: () => void, saving: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<PrivacyTab>('history')
  useModalDialog(dialog)
  return <dialog ref={dialog} aria-labelledby='privacy-title' onCancel={(event) => { event.preventDefault(); if (!saving) { onClose() } }} className='m-auto max-h-[90dvh] w-[min(94vw,640px)] overflow-y-auto rounded-2xl bg-[#FBF9F6] p-5 text-left text-[#3D3028] shadow-xl backdrop:bg-black/30 sm:p-6'>
    <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
      <h2 id='privacy-title' className='text-lg font-semibold'>隐私与保存</h2>
      <div className='flex gap-2'>
        <button type='button' onClick={quickEscape} className={buttonClass}>快速离开</button>
        <button type='button' onClick={onClose} disabled={saving} className={buttonClass}>关闭</button>
      </div>
    </div>
    {saving && <p role='status'>正在保存，请稍候</p>}
    <div className='grid gap-5 md:grid-cols-[150px_minmax(0,1fr)]'>
      <nav aria-label='隐私设置分类' className='flex gap-1 overflow-x-auto border-b border-[#E6DDD5] pb-2 md:sticky md:top-0 md:h-fit md:block md:border-b-0 md:border-r md:pb-0 md:pr-3'>
        {([['history', '聊天记录'], ['memory', '记忆'], ['personal', '个人信息'], ['data', '数据与账号']] as const).map(([value, label]) => <button key={value} type='button' aria-current={tab === value ? 'page' : undefined} onClick={() => setTab(value)} className={`min-h-11 shrink-0 rounded-lg px-3 text-left text-sm ${tab === value ? 'bg-[#F1E7DE] font-semibold text-[#80583F]' : 'hover:bg-[#FFF1E5]'}`}>{label}</button>)}
      </nav>
      <div className='min-w-0'>{React.Children.map(children, child => React.isValidElement(child) ? React.cloneElement(child as React.ReactElement<{ 'data-privacy-tab'?: PrivacyTab, hidden?: boolean }>, { hidden: (child as React.ReactElement<{ 'data-privacy-tab'?: PrivacyTab, hidden?: boolean }>).props['data-privacy-tab'] !== tab }) : child)}</div>
    </div>
  </dialog>
}
