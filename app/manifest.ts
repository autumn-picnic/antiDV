import type { MetadataRoute } from 'next'

/** Home-screen install metadata; icons use the XiaoAn logo mark. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '小安 — 反家暴AI支持助手',
    short_name: '小安',
    description: '安全 · 保密 · 随时在线。专注于反家庭暴力的AI支持助手。',
    start_url: '/',
    display: 'standalone',
    background_color: '#fff7f3',
    theme_color: '#fff7f3',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
