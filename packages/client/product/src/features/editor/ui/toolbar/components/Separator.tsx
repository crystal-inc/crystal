import { useToolbarContext } from '../context/ToolbarContext'

/** Thin visual divider between toolbar groups, orientation-aware. */
export function ToolbarSeparator() {
  const { state } = useToolbarContext()
  const isHorizontal = state.orientation === 'horizontal'

  return (
    <div
      aria-hidden='true'
      data-toolbar-separator
      className={isHorizontal ? 'mx-1 h-7 w-px' : 'my-1 h-px w-7'}
      style={{ background: 'var(--panel-separator)' }}
    />
  )
}
