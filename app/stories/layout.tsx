import type { Metadata } from 'next'

export const metadata: Metadata = {
    alternates: {
        canonical: 'https://anti-dv.vercel.app/stories',
    },
    title: '幸存者故事',
    description:
        '幸存者故事内容正在整理中，敬请期待。',
    openGraph: {
        title: '幸存者故事 — 小安反家暴助手',
        description:
            '幸存者故事内容正在整理中，敬请期待。',
        url: 'https://anti-dv.vercel.app/stories',
    },
}

export default function StoriesLayout({
    children,
}: {
    children: React.ReactNode
}) {
    return <>{children}</>
}
