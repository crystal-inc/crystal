import { useCallback, useRef } from 'react'
import { useInspirationStore } from '@/features/editor/core/stores/inspiration'
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent'
import { closeInspiration } from '@/features/editor/core/operations/interactive/closeInspiration'
import { useMountEffect } from '@repo/shared/react'
import { useShallow } from 'zustand/react/shallow'

/**
 * Read-only view of the inspiration session for components.
 * Components consume this hook, never the store directly.
 *
 * The returned `close` ends the inspiration phase. It is idempotent (safe to
 * call when inactive) and does THREE things:
 *   1. Aborts the active AI agent run — the agent's `runInspiration` BLOCKS
 *      until its signal aborts, so this is the linchpin that ends the loop.
 *   2. Clears the `ai/inspiration/rail` presence marker so the renderer stops
 *      drawing the rail (belt-and-suspenders with the agent's finally-clear).
 *   3. Resets the session store.
 */
export function useInspiration() {
  const view = useInspirationStore(
    useShallow((s) => ({
      active: s.active,
    })),
  )

  const close = useCallback(() => {
    // 1. Abort the agent run so the blocking inspiration loop ends.
    useAiAgentStore.getState().stop()
    // 2. Clear the rail marker (unconditional, idempotent).
    closeInspiration()
    // 3. Reset the session store.
    useInspirationStore.getState().close()
  }, [])

  return { ...view, close }
}

/**
 * Watches the AI-run store for a freshly-stashed `inspiration-set` payload and
 * opens the inspiration session. The agent surfaces ONE main design frame plus
 * a keyed-presence rail of snapshot-image thumbnails; the click→re-layout
 * session is presence-driven (renderer handler ↔ agent). Mount ONCE in the
 * editor root. Side-effect only.
 */
export function useInspirationRun(): void {
  // In-flight guard: the store fires `sync` on EVERY change. The hook mounts
  // once, so the ref is stable.
  const consumingRef = useRef(false)

  useMountEffect(() => {
    const sync = () => {
      const { lastInspirationSet, consumeInspirationSet } = useAiAgentStore.getState()
      if (lastInspirationSet === null || consumingRef.current) return

      consumingRef.current = true
      try {
        useInspirationStore.getState().open(lastInspirationSet.mainFrameId)
        consumeInspirationSet()
      } finally {
        consumingRef.current = false
      }
    }

    sync()
    return useAiAgentStore.subscribe(sync)
  })
}
