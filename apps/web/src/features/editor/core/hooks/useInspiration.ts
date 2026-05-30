import { useInspirationStore } from '@/features/editor/core/stores/inspiration'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { useMountEffect } from '@repo/shared/react'
import { useShallow } from 'zustand/react/shallow'

/**
 * Read-only view of the inspiration session for components.
 * Components consume this hook, never the store directly.
 */
export function useInspiration() {
  return useInspirationStore(
    useShallow((s) => ({
      active: s.active,
      proposalIds: s.proposalIds,
      chosenId: s.chosenId,
      baseX: s.baseX,
      choose: s.choose,
      close: s.close,
    })),
  )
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
