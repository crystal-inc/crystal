import { useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { Pill } from '@repo/ui-kit/containers/Pill'
import { useAiAgent } from '@/features/editor/core/hooks'

/** AI chat input — single glass pill matching the rest of the toolbar. */
export function AiChatInput() {
  const [value, setValue] = useState('')
  const { start, available, status } = useAiAgent()
  const isEmpty = value.trim().length === 0
  const disabled = isEmpty || !available || status === 'running'

  const send = () => {
    if (disabled) return
    void start(value)
    setValue('')
  }

  return (
    <Pill className="!pl-4 !pr-1 w-full">
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
        placeholder={available ? 'Ask anything…' : 'AI unavailable'}
        className="bg-transparent outline-none flex-1 min-w-0 text-sm text-foreground placeholder:text-foreground/40"
      />
      <button
        type="button"
        onClick={send}
        disabled={disabled}
        title="Send"
        className="flex items-center justify-center w-8 h-8 rounded-full text-foreground-secondary hover:bg-surface-hover hover:text-ai transition-colors duration-200 cursor-pointer shrink-0 disabled:opacity-40 disabled:pointer-events-none"
      >
        <ArrowUp size={16} strokeWidth={2} />
      </button>
    </Pill>
  )
}
