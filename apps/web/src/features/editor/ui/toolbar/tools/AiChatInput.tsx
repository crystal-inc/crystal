import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Plus } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { useAiAgent } from '@/features/editor/core/hooks'

// ~5 lines at text-sm / leading-5 (20px) before the textarea starts scrolling.
const MAX_TEXTAREA_HEIGHT = 100

/** AI composer — glass card with an auto-growing prompt field and a bottom
 *  action bar (add placeholder + send). Replaces the old single-line pill. */
export function AiChatInput() {
  const [value, setValue] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { start, available, status } = useAiAgent()
  const isEmpty = value.trim().length === 0
  const disabled = isEmpty || !available || status === 'running'

  // Reset to a single row then grow to content height, capped at the max.
  const autoGrow = () => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }

  const send = () => {
    if (disabled) return
    void start(value)
    setValue('')
    requestAnimationFrame(autoGrow)
  }

  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value)
    autoGrow()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <Glass>
      <div className="flex flex-col w-full rounded-[20px] px-3.5 pt-3 pb-2 gap-1.5">
        <textarea
          ref={textareaRef}
          rows={1}
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={available ? 'Co chcesz zmienić lub utworzyć?' : 'AI niedostępne'}
          style={{ maxHeight: MAX_TEXTAREA_HEIGHT }}
          className="resize-none bg-transparent outline-none w-full text-sm leading-5 text-foreground placeholder:text-foreground/40 overflow-y-auto"
        />
        <div className="flex items-center justify-between">
          <button
            type="button"
            title="Dodaj"
            className="flex items-center justify-center w-8 h-8 rounded-full text-foreground-secondary hover:bg-surface-hover hover:text-ai transition-colors duration-200 cursor-pointer shrink-0"
          >
            <Plus size={18} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={send}
            disabled={disabled}
            title="Wyślij"
            className="flex items-center justify-center w-8 h-8 rounded-full text-foreground-secondary hover:bg-surface-hover hover:text-ai transition-colors duration-200 cursor-pointer shrink-0 disabled:opacity-40 disabled:pointer-events-none"
          >
            <ArrowUp size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
    </Glass>
  )
}
