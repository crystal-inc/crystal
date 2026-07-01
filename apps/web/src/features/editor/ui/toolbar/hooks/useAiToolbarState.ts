import { useCallback, useRef, useState, type TransitionEvent } from 'react'

import { useAiModeStore } from '@/features/editor/core/stores/aiMode'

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
  const aiActive = useAiModeStore((s) => s.aiActive)
  const toggleAi = useAiModeStore((s) => s.toggleAiActive)
  const [hovering, setHovering] = useState(false)
  const [hasInteracted, setHasInteracted] = useState(false)
  const [chatExpanded, setChatExpanded] = useState(false)
  const row2Ref = useRef<HTMLDivElement>(null)
  const aiRef = useRef<HTMLDivElement>(null)

  // Reset hover / interaction / expand state whenever AI mode flips — no effect,
  // just adjust state during render (React's documented alternative to a sync
  // effect). On ACTIVATE, chatExpanded flips back true via
  // `onChatRowTransitionEnd` once row 1's expand animation finishes — that's the
  // signal that lets the consumer drop `overflow-hidden` (chat shadow visible).
  const [prevAiActive, setPrevAiActive] = useState(aiActive)
  if (aiActive !== prevAiActive) {
    setPrevAiActive(aiActive)
    setHovering(false)
    setHasInteracted(false)
    setChatExpanded(false)
  }

  // Row 1's height/margin transition ended. If AI is (still) active it just
  // EXPANDED, so let the consumer drop overflow-hidden. Filtered to the row's
  // OWN transition (not a bubbled child) and re-reads the store so a fast
  // toggle-off mid-animation doesn't wrongly expand.
  const onChatRowTransitionEnd = useCallback((e: TransitionEvent) => {
    if (e.target !== e.currentTarget) return
    if (useAiModeStore.getState().aiActive) setChatExpanded(true)
  }, [])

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
    onChatRowTransitionEnd,
  } as const
}
