import { useState, useCallback } from 'react'

/** Manages the set of collapsed layer node IDs. */
export function useLayerCollapse() {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set())

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }, [])

  return { collapsedIds, setCollapsedIds, toggleCollapse }
}
