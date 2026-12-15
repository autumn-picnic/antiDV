'use client'
import { useEffect, useState } from 'react'

const sizes = { 14: '小', 16: '标准', 18: '大', 20: '特大' }
const spacing = { '1.7': '标准', '2.1': '宽松' }
const defaults = { fontSize: '16', lineHeight: '1.7' }
type Preferences = typeof defaults

export function useReadingSettings() {
  const [preferences, setPreferences] = useState(defaults)
  useEffect(() => {
    try {
      const fontSize = localStorage.getItem('xiaoan.chat.fontSize')
      const lineHeight = localStorage.getItem('xiaoan.chat.lineHeight')
      setPreferences({
        fontSize: fontSize && Object.keys(sizes).includes(fontSize) ? fontSize : defaults.fontSize,
        lineHeight: lineHeight && Object.keys(spacing).includes(lineHeight) ? lineHeight : defaults.lineHeight,
      })
    }
    catch { /* Browser storage is optional. */ }
  }, [])

  function update(next: Preferences) {
    setPreferences(next)
    try {
      localStorage.setItem('xiaoan.chat.fontSize', next.fontSize)
      localStorage.setItem('xiaoan.chat.lineHeight', next.lineHeight)
    }
    catch { /* The preference still applies on this page. */ }
  }
  return { preferences, update }
}

export default function ReadingSettings({ preferences, update }: ReturnType<typeof useReadingSettings>) {
  return <div className="chat-reading-settings">
    {([['fontSize', '字号', sizes], ['lineHeight', '行间距', spacing]] as const).map(([key, title, options]) => (
      <fieldset key={key}>
        <legend>{title}</legend>
        <div className="chat-reading-options">
          {Object.entries(options).map(([value, label]) => (
            <label key={value}>
              <input type="radio" name={key} value={value} checked={preferences[key] === value}
                onChange={() => update({ ...preferences, [key]: value })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    ))}
    <h3>阅读预览</h3>
    <p>你好，我是小安。<br />你可以慢慢说，我在这里。</p>
    <button type="button" onClick={() => update(defaults)}>恢复默认设置</button>
  </div>
}
