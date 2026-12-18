import type { NextRequest } from 'next/server'
import { requireActor } from '@/lib/auth/server'
import { AccessError, accessResponse, assertSameOrigin } from '@/lib/auth/policy'
import { adminExport } from '@/lib/feedback/repository'
import { validateExportScope } from '@/lib/feedback/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** One authenticated, audited request per Excel download, streamed as NDJSON. */
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request)
    const actor = await requireActor(true)
    const text = await request.text()
    if (text.length > 400000) { throw new AccessError(413, '导出范围过大，请缩小选择') }
    let body: unknown
    try { body = JSON.parse(text) }
    catch { throw new AccessError(400, '导出范围格式无效') }
    const events = adminExport(actor, validateExportScope(body))
    // The listing and audit commit before the response starts, so their failures stay HTTP errors.
    const first = await events.next()
    const encoder = new TextEncoder()
    const line = (value: unknown) => encoder.encode(`${JSON.stringify(value)}\n`)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (first.done) { controller.close() }
        else { controller.enqueue(line(first.value)) }
      },
      async pull(controller) {
        try {
          const next = await events.next()
          if (next.done) { controller.close() }
          else { controller.enqueue(line(next.value)) }
        }
        catch {
          console.error('Feedback export stream failed')
          controller.enqueue(line({ type: 'error', message: '导出数据读取失败，请重试' }))
          controller.close()
        }
      },
      async cancel() { await events.return(undefined) },
    })
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
  catch (error) { return accessResponse(error) }
}
