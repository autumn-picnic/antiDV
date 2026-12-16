import type { FC } from 'react'
import React from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { BookOpenIcon, ClockIcon, PencilSquareIcon, ChevronDownIcon } from '@heroicons/react/24/outline'

export interface IHeaderProps {
  accountControls?: React.ReactNode
  title: string
  isSidebarOpen?: boolean
  isResourceOpen?: boolean
  onShowSideBar?: () => void
  onCreateNewChat?: (temporary?: boolean) => void
  onShowResourcePanel?: () => void
  hasSetInputs?: boolean
}

const Header: FC<IHeaderProps> = ({ accountControls, title, isSidebarOpen, isResourceOpen, onShowSideBar, onCreateNewChat, onShowResourcePanel, hasSetInputs }) => (
  <header className="chat-header">
    <div className="chat-brand-row">
      <Link href="/" className="chat-brand" aria-label={`${title}首页`}><Image src="/xiaoan-mark.svg" width={40} height={40} alt="" /></Link>
    </div>
    <nav className="chat-toolbar" aria-label="聊天工具">
      <button type="button" aria-expanded={Boolean(isSidebarOpen)} aria-controls={isSidebarOpen ? 'chat-history-drawer' : undefined} onClick={onShowSideBar}>
        <ClockIcon aria-hidden="true" /><span>历史对话</span><ChevronDownIcon className="chat-toolbar-chevron" aria-hidden="true" />
      </button>
      <div className='flex min-w-0 items-center justify-center gap-1'><button type="button" onClick={() => onCreateNewChat?.(false)}><PencilSquareIcon aria-hidden="true" /><span>新建对话</span></button><button type='button' aria-label='新建临时对话' title='临时对话不会进入历史记录，也不会使用长期记忆' onClick={() => onCreateNewChat?.(true)} className='min-h-11 rounded-lg px-2 text-xs hover:bg-[#FFF1E5]'>临时</button></div>
      {hasSetInputs && <button type="button" aria-expanded={Boolean(isResourceOpen)} aria-controls={isResourceOpen ? 'chat-resources-drawer' : undefined} onClick={onShowResourcePanel}>
        <BookOpenIcon aria-hidden="true" /><span>支持资源</span><ChevronDownIcon className="chat-toolbar-chevron" aria-hidden="true" />
      </button>}
      {accountControls}
    </nav>
  </header>
)

export default React.memo(Header)
