import { Children, type CSSProperties, type ReactNode } from 'react'
import { Pill } from '@repo/ui-kit/containers/Pill'
import { useToolbarContext } from '../context/ToolbarContext'

interface ToolbarBarProps {
  children: ReactNode
  className?: string
  style?: CSSProperties
}

/** Glass pill wrapper that lays out toolbar items horizontally or vertically.
 *  When there's exactly ONE child, padding is dropped so the child's active
 *  state can fill the pill edge-to-edge (matches the Move-pill look). */
export function ToolbarBar({ children, className, style }: ToolbarBarProps) {
  const { state } = useToolbarContext()
  const direction = state.orientation === 'horizontal' ? 'flex-row' : 'flex-col'
  const isSolo = Children.count(children) === 1
  const isCompact = state.variant === 'compact'

  // Padding priority: solo pills always drop padding (so the lone child fills
  // the pill edge-to-edge), even in compact mode. Otherwise compact tightens
  // padding to !p-0.5; default mode leaves Pill's own p-1 in place.
  return (
    <Pill
      className={`${direction} ${isSolo ? '!p-0' : isCompact ? '!p-0.5' : ''} transition-[padding] duration-300 ${className ?? ''}`}
      style={style}
    >
      {children}
    </Pill>
  )
}
