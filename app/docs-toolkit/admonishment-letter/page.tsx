import Image from 'next/image'
import Link from 'next/link'

const image = '/docs-toolkit/admonishment-letter.png'

export const metadata = {
    title: '家庭暴力告诫书模板',
    description: '查看或下载家庭暴力告诫书样本原图。',
    alternates: { canonical: 'https://anti-dv.vercel.app/docs-toolkit/admonishment-letter' },
}

export default function AdmonishmentLetterPage() {
    return (
        <main style={{ minHeight: '100vh', background: 'var(--color-bg)', padding: '16px 16px 48px' }}>
            <div style={{ maxWidth: 830, margin: '0 auto' }}>
                <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, color: 'var(--color-link)', fontSize: 14 }}>
                    <Link href="/docs-toolkit" style={{ lineHeight: '44px', color: 'inherit' }}>← 返回文档工具库</Link>
                    <a href={image} download="家庭暴力告诫书模板.png" style={{ lineHeight: '44px', color: 'inherit' }}>下载原图（PNG）</a>
                </header>
                <h1 style={{ fontSize: 24, color: 'var(--color-text)', margin: '20px 0 8px' }}>家庭暴力告诫书模板</h1>
                <p style={{ fontSize: 14, lineHeight: 1.7, color: 'var(--color-text-muted)', marginBottom: 16 }}>
                    本样本仅供参考。点击图片可查看原图，下载可能会在设备上留下记录。
                </p>
                <a href={image} aria-label="查看家庭暴力告诫书原图" style={{ display: 'block' }}>
                    <Image src={image} width={830} height={1184} unoptimized
                        alt="家庭暴力告诫书空白样本，包含被告诫人信息、家暴记录、证据、告诫内容、公安机关盖章和签收栏"
                        style={{ display: 'block', width: '100%', height: 'auto' }} />
                </a>
            </div>
        </main>
    )
}
