import type { Metadata } from 'next'
import { brandAssets } from '@/config/brand-assets'

export const revalidate = 86400

export const metadata: Metadata = {
    title: '文档工具库',
    alternates: {
        canonical: 'https://xiaoan.app/docs-toolkit',
    },
    description:
        '查看家庭暴力告诫书样本，填写生成人身安全保护令申请书或报警笔录辅助文档。',
    openGraph: {
        title: '文档工具库 — 小安反家暴助手',
        description:
            '查看家庭暴力告诫书样本，填写生成人身安全保护令申请书或报警笔录辅助文档。',
        url: 'https://xiaoan.app/docs-toolkit',
        images: [brandAssets.shareImage],
    },
}

export default function DocsToolkitLayout({
    children,
}: {
    children: React.ReactNode
}) {
    return <>{children}</>
}
