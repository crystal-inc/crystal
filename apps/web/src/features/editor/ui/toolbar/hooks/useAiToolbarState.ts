import { useCallback, useEffect, useRef, useState } from 'react'
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent'

const CHAT_EXPAND_MS = 300

/** State machine for the AI-mode toolbar:
 *  - `aiActive` — AI mode is on (chat row + tools row + AI pill at top-right)
 *  - `hovering` — user is hovering the tool row; row 1 collapses, tools expand
 *  - `chatExpanded` — flips true after the row-1 expand transition finishes;
 *    lets the consumer drop `overflow-hidden` so the chat input's drop shadow
 *    becomes visible. Stays false while collapsed or mid-animation.
 *  - `hasInteracted` — guards against the row-2 mouseenter that auto-fires
 *    right after activation (because the user's cursor is sitting where the
 *    AI button used to be); only flips true after the mouse genuinely leaves
 *    the row-2 / AI area.
 *
 *  Mouse handlers + refs are exposed so the consumer can wire them to the
 *  matching DOM elements. Leaving row 2 for the AI pill (or vice versa) does
 *  NOT toggle hover off — needed so the AI pill sliding into row 2 under the
 *  cursor doesn't immediately bounce back.
 */
export function useAiToolbarState() {
  // `aiActive` is the toolbar's view of the single AI-mode source of truth in
  // the aiAgent store — `stateProvider.getTheme` reads the same flag to turn
  // the selection highlight purple, and the agent reads selection as context
  // only while it's on.
  const aiActive = useAiAgentStore((s) => s.aiMode)
  const toggleAiMode = useAiAgentStore((s) => s.toggleAiMode)
  const [hovering, setHovering] = useState(false)
  const [hasInteracted, setHasInteracted] = useState(false)
  const [chatExpanded, setChatExpanded] = useState(false)
  const row2Ref = useRef<HTMLDivElement>(null)
  const aiRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (aiActive) {
      setHasInteracted(false)
      setHovering(false)
      const t = setTimeout(() => setChatExpanded(true), CHAT_EXPAND_MS)
      return () => clearTimeout(t)
    }
    // Reset hover/interaction state on deactivate too — otherwise the AI pill
    // would keep its hovered translateY and slide below the collapsed toolbar.
    setChatExpanded(false)
    setHovering(false)
    setHasInteracted(false)
  }, [aiActive])

  const toggleAi = useCallback(() => toggleAiMode(), [toggleAiMode])

  const onAreaEnter = useCallback(() => {
    if (!hasInteracted) return
    setHovering(true)
  }, [hasInteracted])

  const onRow2Leave = useCallback((e: React.MouseEvent) => {
    if (aiRef.current?.contains(e.relatedTarget as Node | null)) return
    setHasInteracted(true)
    setHovering(false)
  }, [])

  const onAiLeave = useCallback((e: React.MouseEvent) => {
    if (row2Ref.current?.contains(e.relatedTarget as Node | null)) return
    setHasInteracted(true)
    setHovering(false)
  }, [])

  return {
    aiActive,
    toggleAi,
    hovering,
    chatExpanded,
    row2Ref,
    aiRef,
    onAreaEnter,
    onRow2Leave,
    onAiLeave,
  } as const
}
