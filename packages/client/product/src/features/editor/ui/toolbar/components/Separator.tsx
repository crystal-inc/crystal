import { useToolbarContext } from '../context/ToolbarContext'

/** Thin visual divider between toolbar groups, orientation-aware. */
export function ToolbarSeparator() {
  const { state } = useToolbarContext()
  const isHorizontal = state.orientation === 'horizontal'

  return (
    <div
      className={`${isHorizontal ? 'w-px h-4' : 'h-px w-4'} bg-border/50 mx-0.5`}
    />
  )
}
