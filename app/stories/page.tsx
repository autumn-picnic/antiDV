import type { FC } from 'react'
import Link from 'next/link'

export const revalidate = 86400

const focusStyle = `
@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; transition: none !important; }
}
a:focus-visible { outline: 2px solid var(--color-coral); outline-offset: 2px; }
`

const StoriesPage: FC = () => {
    return (
        <div
            style={{
                minHeight: '100vh',
                backgroundColor: 'var(--color-bg)',
                fontFamily: "'Noto Sans SC', system-ui, sans-serif",
                color: 'var(--color-text)',
            }}
        >
            <style dangerouslySetInnerHTML={{ __html: focusStyle }} />

            {/* Masthead */}
            <header
                style={{
                    backgroundColor: 'var(--color-text)',
                    padding: '48px 24px',
                    textAlign: 'center',
                }}
            >
                <Link
                    href="/"
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 14,
                        color: 'var(--color-link)',
                        textDecoration: 'none',
                        marginBottom: 32,
                        minHeight: 44,
                    }}
                >
                    ← 首页
                </Link>
                <h1
                    style={{
                        fontFamily: "'Noto Serif SC', serif",
                        fontSize: 32,
                        fontWeight: 700,
                        color: 'var(--color-bg)',
                        marginBottom: 12,
                    }}
                >
                    幸存者故事
                </h1>
            </header>

            <main style={{ maxWidth: 800, margin: '0 auto', padding: '48px 24px 80px', textAlign: 'center' }}>
                <p>幸存者故事正在整理中，敬请期待。</p>
            </main>
        </div>
    )
}

export default StoriesPage
