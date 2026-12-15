'use client'
import type { CSSProperties } from 'react'
import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'

type BackSource = 'chat' | 'home'

const TARGETS: Record<BackSource, { href: string, label: string }> = {
    chat: { href: '/chat', label: '返回聊天' },
    home: { href: '/', label: '返回首页' },
}

interface BackLinkProps {
    style?: CSSProperties
    className?: string
}

function Inner({ source, style, className }: BackLinkProps & { source: BackSource }) {
    const target = TARGETS[source]
    return <Link href={target.href} style={style} className={className} aria-label={target.label}>
        ← {target.label}
    </Link>
}

function SearchAwareBackLink(props: BackLinkProps) {
    const searchParams = useSearchParams()
    const source: BackSource = searchParams?.get('from') === 'chat' ? 'chat' : 'home'
    return <Inner {...props} source={source} />
}

/**
 * Back link that returns to where the user came from.
 * Entry points append `?from=chat` when linking from the chat page; otherwise it falls back to the home page.
 * (We avoid history.back() because the chat page's BackExitGuard turns browser-back into a quick exit.)
 */
export default function BackLink(props: BackLinkProps) {
    return <Suspense fallback={<Inner {...props} source="home" />}>
        <SearchAwareBackLink {...props} />
    </Suspense>
}
