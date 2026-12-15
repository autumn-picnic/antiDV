import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { brandAssets } from '@/config/brand-assets'
import HomeHeader from '../components/home-header'
import '../styles/figma-home.css'

export const metadata: Metadata = {
  title: '隐私规则',
  alternates: { canonical: '/privacy' },
  robots: { index: false },
}

export default function PrivacyPage() {
  return (
    <div className="figma-home min-h-screen" style={{ fontFamily: '\'PingFang SC\', \'Noto Sans SC\', \'Microsoft YaHei\', system-ui, sans-serif' }}>
      <HomeHeader privacy />
      <main className="mx-auto flex max-w-2xl flex-col items-center px-6 py-12 text-center md:py-20">
        <Image src={brandAssets.values.privacy} alt="" width={450} height={412} className="mb-6 h-auto w-40 md:w-52" />
        <h1 className="text-3xl font-semibold md:text-4xl">隐私规则</h1>
        <p className="mt-5 leading-8 md:text-lg">小安的隐私规则正在整理中，发布后可在这里查看。</p>
        <Link href="/" className="mt-8 inline-flex min-h-11 items-center rounded-full bg-[var(--color-text)] px-7 text-white hover:opacity-90">返回首页</Link>
      </main>
    </div>
  )
}
