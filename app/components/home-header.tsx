import Image from 'next/image'
import Link from 'next/link'
import LoginBoundary from '@/app/components/account/login-boundary'
import HomeAccountControls from '@/app/components/account/home-account-controls'

export default function HomeHeader({ privacy = false }: { privacy?: boolean }) {
  return (
    <header className="home-header">
      <Link href="/" className="home-brand" aria-label="小安首页">
        <Image src="/xiaoan-mark.svg" width={40} height={40} alt="" />
      </Link>
      <nav aria-label="主导航" className="home-nav">
        <a href="/#support">小安帮你</a>
        <a href="/#questions">关于家暴</a>
        <a href="/#welcome">小安是谁</a>
        <a href="/#message">有话要说</a>
        <Link href="/privacy" aria-current={privacy ? 'page' : undefined}>隐私说明</Link>
      </nav>
      <LoginBoundary><HomeAccountControls /></LoginBoundary>
    </header>
  )
}
