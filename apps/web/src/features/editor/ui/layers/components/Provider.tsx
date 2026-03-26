import { useMemo, type ReactNode } from 'react'
import { LayersContext, type LayersContextValue } from '../context/LayersContext'
import { useLayerCollapse } from '../hooks/useLayerCollapse'

interface LayersProviderProps {
  children: ReactNode
}

export function LayersProvider({ children }: LayersProviderProps) {
  const { collapsedIds, setCollapsedIds, toggleCollapse } = useLayerCollapse()

  const value = useMemo<LayersContextValue>(
    () => ({
      state: { collapsedIds },
      actions: { toggleCollapse, setCollapsedIds },
      meta: {},
    }),
    [collapsedIds, toggleCollapse, setCollapsedIds],
  )

  return <LayersContext value={value}>{children}</LayersContext>
}
