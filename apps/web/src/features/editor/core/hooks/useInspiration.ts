import { useCallback, useRef } from 'react'
import { useInspirationStore } from '@/features/editor/core/stores/inspiration'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent'
import { closeInspiration } from '@/features/editor/core/operations/interactive/closeInspiration'
import { useMountEffect } from '@repo/shared/react'
import { useShallow } from 'zustand/react/shallow'

/**
 * Read-only view of the inspiration session for components.
 * Components consume this hook, never the store directly.
 *
 * The returned `close` performs the teardown commit (keep chosen, remove the
 * rest, reposition to baseX as ONE undoable action) before resetting the
 * session store. When there is no active session or no chosen frame, it skips
 * the write and just resets.
 */
export function useInspiration() {
  const view = useInspirationStore(
    useShallow((s) => ({
      active: s.active,
      proposalIds: s.proposalIds,
      chosenId: s.chosenId,
      baseX: s.baseX,
      choose: s.choose,
    })),
  )

  const close = useCallback(async () => {
    const { active, proposalIds, chosenId, baseX, close: reset } = useInspirationStore.getState()
    if (active && chosenId !== null) {
      await closeInspiration({ proposalIds, chosenId, baseX })
    }
    reset()
  }, [])

  return { ...view, close }
}

/**
 * Watches the selection store and, while an inspiration session is active,
 * promotes a single-node selection that matches a proposal id to the chosen
 * frame. Mount ONCE in the editor root. Side-effect only; returns nothing.
 */
export function useInspirationSelectionSync(): void {
  useMountEffect(() => {
    const sync = () => {
      const inspiration = useInspirationStore.getState()
      if (!inspiration.active) return

      const { selectedIds } = useSelectionStore.getState()
      if (selectedIds.size !== 1) return

      const [id] = selectedIds
      if (id === undefined) return
      if (!inspiration.proposalIds.includes(id)) return

      inspiration.choose(id)
    }

    sync()
    return useSelectionStore.subscribe(sync)
  })
}

/**
 * Watches the AI-run store for a freshly-stashed `inspiration-set` payload and
 * consumes it. The inspiration phase now surfaces ONE main design frame plus a
 * keyed-presence rail of snapshot-image thumbnails for the alternatives — the
 * click→re-layout session is wired in a later task. For now this hook simply
 * marks the set consumed so the rail's `inspiration-set` event fires exactly
 * once. Mount ONCE in the editor root. Side-effect only.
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
        consumeInspirationSet()
      } finally {
        consumingRef.current = false
      }
    }

    sync()
    return useAiAgentStore.subscribe(sync)
  })
}
