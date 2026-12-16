'use client'
import React, { useEffect, useRef, useState } from 'react'
import type { ReplyWaiting } from '@/types/chatflow'
import s from './style.module.css'

/** Minimum time a label stays visible, so fast stages don't flicker. */
const MIN_LABEL_MS = 700
const SLOW_SEND_MS = 600
const LONG_MS = 12000
const VERY_LONG_MS = 25000

// Copy must stay topic-neutral: it can be seen by people nearby or read aloud by a screen reader.
const COPY = {
  sending: '正在发送…',
  slowSending: '网络有点慢，还在发送…',
  understand: '小安在读你的消息…',
  prepare: '在整理能帮到你的信息…',
  compose: '在想怎么说更清楚…',
  check: '再核对一遍，确保说法准确…',
  long: '这次想得久一点，请再等等。你的消息已经送达。',
  veryLong: '还在处理。可以继续等，也可以停止回复，你的话会放回输入框。',
} as const
type LabelKey = keyof typeof COPY

function stageLabel(waiting: ReplyWaiting, elapsed: number): LabelKey | null {
  if (!waiting.received) { return elapsed >= LONG_MS ? 'slowSending' : elapsed >= SLOW_SEND_MS ? 'sending' : null }
  if (elapsed >= VERY_LONG_MS) { return 'veryLong' }
  if (elapsed >= LONG_MS) { return 'long' }
  if (waiting.stage === 'check') { return 'check' }
  if (waiting.stage === 'compose' || waiting.activity > 0) { return 'compose' }
  if (waiting.stage === 'prepare') { return 'prepare' }
  return 'understand'
}

function useElapsed(startedAt: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  return Math.max(0, now - startedAt)
}

/** Breathing ring around the avatar; nudges when reasoning chunks actually arrive. */
export function WaitingRing({ activity }: { activity: number }) {
  const [pulse, setPulse] = useState(0)
  const last = useRef(0)
  useEffect(() => {
    if (!activity || Date.now() - last.current < 900) { return }
    last.current = Date.now()
    setPulse(value => value + 1)
  }, [activity])
  return <>
    <span aria-hidden="true" className={s.ring} />
    {pulse > 0 && <span key={pulse} aria-hidden="true" className={s.nudge} />}
  </>
}

export default function WaitingStatus({ waiting, onStop }: { waiting: ReplyWaiting, onStop?: () => void }) {
  const elapsed = useElapsed(waiting.startedAt)
  const target = stageLabel(waiting, elapsed)
  const [shown, setShown] = useState<{ key: LabelKey | null, at: number }>({ key: null, at: 0 })

  useEffect(() => {
    if (target === shown.key) { return }
    // Later stages replace earlier ones that were still queued, so the label only moves forward.
    const wait = shown.key ? Math.max(0, MIN_LABEL_MS - (Date.now() - shown.at)) : 0
    const timer = setTimeout(() => setShown({ key: target, at: Date.now() }), wait)
    return () => clearTimeout(timer)
  }, [target, shown])

  const redacted = waiting.redactedCount ?? 0
  const long = elapsed >= LONG_MS
  return (
    <div className={s.status}>
      {shown.key && <span key={shown.key} className={s.label}>{COPY[shown.key]}</span>}
      {redacted > 0 && (
        <span className={s.privacy}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          已隐去 {redacted} 处个人信息
        </span>
      )}
      {elapsed >= VERY_LONG_MS && waiting.received && onStop && (
        <button type="button" className={s.stop} onClick={onStop}>停止回复</button>
      )}
      {/* Announce once when the wait gets long; the start is announced by the page already. */}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{long ? (waiting.received ? '仍在处理，你的消息已经送达。' : '网络有点慢，还在发送。') : ''}</span>
    </div>
  )
}
