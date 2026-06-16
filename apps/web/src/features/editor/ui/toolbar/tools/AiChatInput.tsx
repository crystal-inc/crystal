import { useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Plus } from 'lucide-react'
import { Glass } from '@repo/ui-kit/containers/Glass'
import { cn } from '@repo/ui-kit/utils/cn'
import { useAiAgent } from '@/features/editor/core/hooks'
import { AI_ROW_COLLAPSED_H } from '../constants'

interface AiChatInputProps {
  /** Focused/expanded layout (100px, plus button, bottom action bar). */
  expanded?: boolean
  onFocus?: () => void
  onBlur?: () => void
}

/** AI composer. One persistent textarea fills the glass card; the `+`/`↑`
 *  controls live in a bottom-pinned band (height = collapsed row height) that
 *  flex-centers them. Collapsed: the band fills the card, so the controls sit
 *  EXACTLY in the middle — no magic offset, and they re-center automatically if
 *  the row height ever changes. Expanded: the band stays `AI_ROW_COLLAPSED_H`
 *  tall at the bottom, so the controls keep the same distance above the
 *  (animation-stable) bottom edge → identical screen position, zero jump across
 *  the expand. The textarea node never remounts, so focus survives the expand
 *  (blur would otherwise collapse it instantly). */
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
        className="relative w-full h-full overflow-hidden transition-[border-radius] duration-100 ease-out"
        // Collapsed radius is a FIXED value (= half the collapsed height → a true
        // pill at 42px), NOT `rounded-full`. `rounded-full` is height-relative, so
        // on collapse it re-evaluates against the still-tall 100px card and the
        // corners balloon 16→50px before the height shrinks. A fixed 16↔21 delta
        // animates smoothly, in lockstep with the height (same 100ms / ease-out).
        style={{ borderRadius: expanded ? 16 : AI_ROW_COLLAPSED_H / 2 }}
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
              ? 'left-3.5 right-3.5 top-3'
              : 'left-3.5 right-12 top-1/2 -translate-y-1/2 h-5',
          )}
          // Expanded: stop the textarea exactly at the control band's top edge.
          style={expanded ? { bottom: AI_ROW_COLLAPSED_H } : undefined}
        />

        {/* Bottom control band — height = collapsed row height, pinned to the
            (animation-stable) bottom edge. `pointer-events-none` so its empty
            middle passes clicks through to the textarea in the collapsed state
            (where the band overlays the whole card); each control opts back in
            via `pointer-events-auto`. */}
        <div
          className="pointer-events-none absolute inset-x-2 bottom-0 flex items-center justify-between"
          style={{ height: AI_ROW_COLLAPSED_H }}
        >
          {/* Plus — placeholder. Hidden in collapsed but keeps its slot so the
              send stays put; fades in on expand. */}
          <button
            type="button"
            title="Dodaj"
            className={cn(
              'flex items-center justify-center w-8 h-8 rounded-full shrink-0',
              'text-foreground-secondary hover:bg-surface-hover hover:text-ai',
              'transition-[color,background-color,opacity] duration-200 cursor-pointer',
              expanded ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <Plus size={18} strokeWidth={2} />
          </button>

          {/* Send. */}
          <button
            type="button"
            onClick={send}
            disabled={disabled}
            title="Wyślij"
            className={cn(
              'pointer-events-auto flex items-center justify-center w-8 h-8 rounded-full shrink-0',
              'text-foreground-secondary hover:bg-surface-hover hover:text-ai',
              'transition-colors duration-200 cursor-pointer',
              'disabled:opacity-40 disabled:pointer-events-none',
            )}
          >
            <ArrowUp size={16} strokeWidth={2} />
          </button>
        </div>
      </div>
    </Glass>
  )
}
