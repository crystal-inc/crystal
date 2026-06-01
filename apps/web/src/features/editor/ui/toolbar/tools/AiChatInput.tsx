import { useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Plus } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useAiAgent } from '@/features/editor/core/hooks'

interface AiChatInputProps {
  /** Focused/expanded layout (100px, plus button, bottom action bar). */
  expanded?: boolean
  onFocus?: () => void
  onBlur?: () => void
}

/** AI composer. One persistent textarea fills the glass card; the `+`/`↑`
 *  controls are absolutely positioned and move between the collapsed (single
 *  row, arrow inline-right) and expanded (textarea + bottom action bar)
 *  arrangements via class toggles — the textarea node never remounts, so focus
 *  survives the expand (blur would otherwise collapse it instantly). */
export function AiChatInput({ expanded = false, onFocus, onBlur }: AiChatInputProps) {
  const [value, setValue] = useState('')
  const { start, available, status } = useAiAgent()
  const isEmpty = value.trim().length === 0
  const disabled = isEmpty || !available || status === 'running'

  const send = () => {
    if (disabled) return
    void start(value)
    setValue('')
  }

  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => setValue(e.target.value)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <Glass>
      <div
        className={cn(
          'relative w-full h-full overflow-hidden transition-[border-radius] duration-150 ease-out',
          expanded ? 'rounded-[16px]' : 'rounded-full',
        )}
      >
        <textarea
          value={value}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={available ? 'Ask for anything' : 'AI niedostępne'}
          className={cn(
            'absolute resize-none bg-transparent outline-none text-sm leading-5',
            'text-foreground placeholder:text-foreground/40 overflow-y-auto',
            expanded
              ? 'left-3.5 right-3.5 top-3 bottom-11'
              : 'left-3.5 right-12 top-1/2 -translate-y-1/2 h-5',
          )}
        />

        {/* Send — inline-right when collapsed, bottom-right when expanded. */}
        <button
          type="button"
          onClick={send}
          disabled={disabled}
          title="Wyślij"
          className={cn(
            'absolute flex items-center justify-center w-8 h-8 rounded-full',
            'text-foreground-secondary hover:bg-surface-hover hover:text-ai',
            'transition-colors duration-200 cursor-pointer shrink-0',
            'disabled:opacity-40 disabled:pointer-events-none',
            expanded ? 'right-2 bottom-2' : 'right-2 top-1/2 -translate-y-1/2',
          )}
        >
          <ArrowUp size={16} strokeWidth={2} />
        </button>

        {/* Plus — placeholder only, expanded layout only. */}
        {expanded && (
          <button
            type="button"
            title="Dodaj"
            className={cn(
              'absolute left-2 bottom-2 flex items-center justify-center w-8 h-8 rounded-full',
              'text-foreground-secondary hover:bg-surface-hover hover:text-ai',
              'transition-colors duration-200 cursor-pointer shrink-0',
            )}
          >
            <Plus size={18} strokeWidth={2} />
          </button>
        )}
      </div>
    </Glass>
  )
}
