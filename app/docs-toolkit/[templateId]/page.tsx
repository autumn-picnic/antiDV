'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { templates } from '../templates'

export default function TemplateFormPage() {
    const params = useParams()
    const templateId = params.templateId as string
    const template = templates.find(t => t.id === templateId)

    const [formData, setFormData] = useState<Record<string, string>>({})
    const [generating, setGenerating] = useState(false)
    const [error, setError] = useState('')

    if (!template) {
        return (
            <div style={{ minHeight: '100vh', background: 'var(--color-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div style={{ textAlign: 'center' }}>
                    <p style={{ fontFamily: "'Noto Sans SC', sans-serif", fontSize: 16, color: 'var(--color-text-muted)', marginBottom: 16 }}>未找到该模板</p>
                    <Link href="/docs-toolkit" style={{ color: 'var(--color-link)', textDecoration: 'none', fontFamily: "'Noto Sans SC', sans-serif" }}>
                        ← 返回文档工具库
                    </Link>
                </div>
            </div>
        )
    }

    const localOnly = templateId === 'protection-order' || templateId === 'admonishment-letter'

    const handleChange = (key: string, value: string) => {
        setFormData(prev => ({ ...prev, [key]: value }))
        setError('')
    }

    const handleGenerate = async () => {
        // Validate required fields
        const missing = template.fields.filter(f => f.required && !formData[f.key]?.trim())
        if (missing.length > 0) {
            setError(`请填写以下必填项：${missing.map(f => f.label).join('、')}`)
            return
        }

        setGenerating(true)
        setError('')

        try {
            let blob: Blob
            if (localOnly) {
                const { generateLegalDocument } = await import('../legal-documents')
                blob = await generateLegalDocument(templateId, formData)
            } else {
                const res = await fetch('/api/generate-doc', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ templateId: template.id, fields: formData }),
                })

                if (!res.ok) {
                    throw new Error('生成文档失败，请重试')
                }

                blob = await res.blob()
            }
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `${template.name}.docx`
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(url)
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : '生成文档失败，请重试')
        } finally {
            setGenerating(false)
        }
    }

    return (
        <div style={{ minHeight: '100vh', background: 'var(--color-bg)' }}>
            {/* Header */}
            <header style={{
                padding: '16px 24px',
                borderBottom: '1px solid var(--color-border)',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                background: '#fff',
            }}>
                <Link href="/docs-toolkit" style={{ color: 'var(--color-link)', textDecoration: 'none', fontFamily: "'Noto Sans SC', sans-serif", fontSize: 14 }}>
                    ← 返回文档工具库
                </Link>
            </header>

            <div style={{ maxWidth: 640, margin: '0 auto', padding: '32px 24px 64px' }}>
                {/* Title */}
                <div style={{ textAlign: 'center', marginBottom: 32 }}>
                    <span style={{ fontSize: 40 }}>{template.icon}</span>
                    <h1 style={{
                        fontFamily: "'Noto Serif SC', serif",
                        fontSize: 24,
                        color: 'var(--color-text)',
                        marginTop: 12,
                        marginBottom: 8,
                    }}>
                        {template.name}
                    </h1>
                    <p style={{
                        fontFamily: "'Noto Sans SC', sans-serif",
                        fontSize: 14,
                        color: 'var(--color-text-muted)',
                        lineHeight: 1.6,
                    }}>
                        {template.description}
                    </p>
                </div>

                {localOnly && (
                    <aside style={{
                        marginBottom: 20, padding: '14px 18px', borderRadius: 8,
                        background: '#F0F8F4', border: '1px solid #C8E0D4',
                        color: '#315B47', fontSize: 15, lineHeight: 1.7,
                    }}>
                        <strong>所有项目均为选填，可直接下载空白模板。</strong>
                        <p>文档在您设备的浏览器中生成，您填写的信息不会上传至数据库。</p>
                        <p>下载文件可能会在设备上留下记录。请勿在与他人共用的设备上填写或下载。</p>
                    </aside>
                )}

                {/* Form */}
                <div style={{
                    background: '#fff',
                    borderRadius: 12,
                    padding: '28px 24px',
                    border: '1px solid var(--color-border)',
                }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                        {template.fields.map(field => (
                            <div key={field.key}>
                                <label style={{
                                    display: 'block',
                                    fontFamily: "'Noto Sans SC', sans-serif",
                                    fontSize: 14,
                                    color: 'var(--color-text)',
                                    marginBottom: 6,
                                    fontWeight: 500,
                                }}>
                                    {field.label}
                                    {field.required && <span style={{ color: 'var(--color-link)', marginLeft: 4 }}>*</span>}
                                </label>

                                {field.type === 'textarea' ? (
                                    <textarea
                                        value={formData[field.key] || ''}
                                        onChange={e => handleChange(field.key, e.target.value)}
                                        placeholder={field.placeholder}
                                        rows={4}
                                        style={{
                                            width: '100%',
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            border: '1px solid var(--color-border)',
                                            fontFamily: "'Noto Sans SC', sans-serif",
                                            fontSize: 14,
                                            color: 'var(--color-text)',
                                            resize: 'vertical',
                                            outline: 'none',
                                            lineHeight: 1.6,
                                            boxSizing: 'border-box',
                                        }}
                                    />
                                ) : field.type === 'select' ? (
                                    <select
                                        value={formData[field.key] || ''}
                                        onChange={e => handleChange(field.key, e.target.value)}
                                        style={{
                                            width: '100%',
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            border: '1px solid var(--color-border)',
                                            fontFamily: "'Noto Sans SC', sans-serif",
                                            fontSize: 14,
                                            color: formData[field.key] ? 'var(--color-text)' : '#aaa',
                                            background: '#fff',
                                            outline: 'none',
                                            boxSizing: 'border-box',
                                        }}
                                    >
                                        <option value="">{field.placeholder}</option>
                                        {field.options?.map(opt => (
                                            <option key={opt} value={opt}>{opt}</option>
                                        ))}
                                    </select>
                                ) : (
                                    <input
                                        type={field.type === 'date' ? 'date' : 'text'}
                                        value={formData[field.key] || ''}
                                        onChange={e => handleChange(field.key, e.target.value)}
                                        placeholder={field.placeholder}
                                        style={{
                                            width: '100%',
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            border: '1px solid var(--color-border)',
                                            fontFamily: "'Noto Sans SC', sans-serif",
                                            fontSize: 14,
                                            color: 'var(--color-text)',
                                            outline: 'none',
                                            boxSizing: 'border-box',
                                        }}
                                    />
                                )}
                            </div>
                        ))}
                    </div>

                    {/* Error */}
                    {error && (
                        <p style={{
                            marginTop: 16,
                            fontFamily: "'Noto Sans SC', sans-serif",
                            fontSize: 13,
                            color: '#d9534f',
                            lineHeight: 1.5,
                        }}>
                            {error}
                        </p>
                    )}

                    {/* Generate Button */}
                    <button
                        onClick={handleGenerate}
                        disabled={generating}
                        style={{
                            marginTop: 24,
                            width: '100%',
                            padding: '14px 0',
                            borderRadius: 8,
                            border: 'none',
                            background: generating ? '#ccc' : 'var(--color-link)',
                            color: '#fff',
                            fontFamily: "'Noto Sans SC', sans-serif",
                            fontSize: 16,
                            fontWeight: 600,
                            cursor: generating ? 'not-allowed' : 'pointer',
                            transition: 'background 0.2s',
                        }}
                    >
                        {generating ? '正在生成...' : '生成并下载文档 (.docx)'}
                    </button>
                </div>

                {!localOnly && (
                    <div style={{
                        marginTop: 24,
                        padding: '14px 18px',
                        background: '#F0F8F4',
                        borderRadius: 8,
                        border: '1px solid #C8E0D4',
                    }}>
                        <p style={{
                            fontFamily: "'Noto Sans SC', sans-serif",
                            fontSize: 13,
                            color: 'var(--color-safe)',
                            lineHeight: 1.7,
                        }}>
                            🔒 隐私保障：您填写的信息仅用于生成文档，生成过程在服务端即时完成，不会存储任何个人数据。
                        </p>
                    </div>
                )}
            </div>
        </div>
    )
}
