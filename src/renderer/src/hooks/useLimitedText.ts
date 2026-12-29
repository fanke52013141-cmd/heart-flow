import { useState, type ClipboardEvent, type ChangeEvent } from 'react'

export function useLimitedText(value: string, change: (text: string) => void, limit: number) {
  const [warning, setWarning] = useState('')
  const [composing, setComposing] = useState<string>()
  const reject = (length: number) => {
    if (length <= Math.max(limit, value.length)) return false
    setWarning(`超出 ${length - limit} 个字符，本次输入未插入。请精简或分段添加。`)
    return true
  }
  const accept = (text: string) => {
    if (!reject(text.length)) {
      setWarning('')
      change(text)
    }
  }
  return {
    warning, clear: () => setWarning(''),
    props: {
      value: composing ?? value,
      onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
        const { selectionStart, selectionEnd } = event.currentTarget
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
        if (reject(value.length - (selectionEnd - selectionStart) + text.length)) event.preventDefault()
      },
      onCompositionStart: () => setComposing(value),
      onCompositionEnd: (event: React.CompositionEvent<HTMLTextAreaElement>) => {
        setComposing(undefined)
        accept(event.currentTarget.value)
      },
      onChange(event: ChangeEvent<HTMLTextAreaElement>) {
        if ((event.nativeEvent as InputEvent).isComposing) setComposing(event.target.value)
        else accept(event.target.value)
      }
    }
  }
}
