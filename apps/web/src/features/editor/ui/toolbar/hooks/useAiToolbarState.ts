import { useCallback, useEffect, useState } from 'react'
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent'

/** State for the AI-mode toolbar — two orthogonal flags:
 *  - `aiActive` — AI mode on (the AI input row exists above the static toolbar).
 *    Single source of truth lives in the aiAgent store; `stateProvider.getTheme`
 *    reads the same flag to turn the selection highlight pink.
 *  - `focused` — the composer textarea has focus → expanded (100px); blur ALWAYS
 *    collapses back to 48px. Deactivating AI resets focus so reopening starts
 *    collapsed. */
export function useAiToolbarState() {
  const aiActive = useAiAgentStore((s) => s.aiMode)
  const toggleAiMode = useAiAgentStore((s) => s.toggleAiMode)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!aiActive) setFocused(false)
  }, [aiActive])

  const toggleAi = useCallback(() => toggleAiMode(), [toggleAiMode])
  const onFocus = useCallback(() => setFocused(true), [])
  const onBlur = useCallback(() => setFocused(false), [])

  return { aiActive, toggleAi, focused, onFocus, onBlur } as const
}
