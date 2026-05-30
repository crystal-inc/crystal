import { useCallback, useRef } from 'react'
import { useInspirationStore } from '@/features/editor/core/stores/inspiration'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent'
import { requireGraph } from '@/features/editor/core/stores/scene'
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
 * opens the inspiration session for it — resolving `baseX` from the live scene
 * graph (the drain site has no scene access). Marks the set consumed so it
 * opens exactly once. Mount ONCE in the editor root. Side-effect only.
 */
export function useInspirationRun(): void {
  // In-flight guard: the store fires `sync` on EVERY change, and the teardown
  // path `await`s before `consumeInspirationSet()` clears the set. Without this
  // ref a second `sync` can re-enter during the await window while the set is
  // still non-null and the prior phase still active → a redundant teardown +
  // double `open()` of the same set. The hook mounts once, so the ref is stable.
  const consumingRef = useRef(false)

  useMountEffect(() => {
    const sync = async () => {
      const { lastInspirationSet, consumeInspirationSet } = useAiAgentStore.getState()
      if (lastInspirationSet === null || consumingRef.current) return

      consumingRef.current = true
      try {
        // If a prior phase is still active, tear it down first — keep its chosen,
        // remove its rejects (the SAME teardown `close()` runs) — before opening
        // the new set. `closeInspiration` reads the prior session state itself.
        const prior = useInspirationStore.getState()
        if (prior.active && prior.chosenId !== null) {
          await closeInspiration({
            proposalIds: prior.proposalIds,
            chosenId: prior.chosenId,
            baseX: prior.baseX,
          })
        }

        const { proposalIds, baseId } = lastInspirationSet
        const baseX = requireGraph().getNode(baseId)?.components.transform?.x ?? 0
        useInspirationStore.getState().open({ proposalIds, chosenId: baseId, baseX })
        consumeInspirationSet()
      } finally {
        consumingRef.current = false
      }
    }

    sync()
    return useAiAgentStore.subscribe(sync)
  })
}
