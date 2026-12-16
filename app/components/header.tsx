import type { FC } from 'react'
import React, { useEffect, useRef } from 'react'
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

function NewChatMenu({ onCreateNewChat }: Pick<IHeaderProps, 'onCreateNewChat'>) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const closeOutside = (event: Event) => {
      if (menu.current && !menu.current.contains(event.target as Node)) { menu.current.open = false }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [])
  const close = () => {
    if (!menu.current) { return }
    menu.current.open = false
    menu.current.querySelector('summary')?.focus()
  }
  const create = (temporary: boolean) => {
    close()
    onCreateNewChat?.(temporary)
  }
  return (
    <details className="chat-new-menu" ref={menu} onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation()
        close()
      }
    }}>
      <summary><PencilSquareIcon aria-hidden="true" /><span>新建对话</span><ChevronDownIcon className="chat-toolbar-chevron" aria-hidden="true" /></summary>
      <div className="chat-new-menu-options">
        <button type="button" onClick={() => create(false)}>新建普通对话</button>
        <button type="button" onClick={() => create(true)}>新建临时对话</button>
      </div>
    </details>
  )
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
      <NewChatMenu onCreateNewChat={onCreateNewChat} />
      {hasSetInputs && <button type="button" aria-expanded={Boolean(isResourceOpen)} aria-controls={isResourceOpen ? 'chat-resources-drawer' : undefined} onClick={onShowResourcePanel}>
        <BookOpenIcon aria-hidden="true" /><span>支持资源</span><ChevronDownIcon className="chat-toolbar-chevron" aria-hidden="true" />
      </button>}
      {accountControls}
    </nav>
  </header>
)

export default React.memo(Header)
