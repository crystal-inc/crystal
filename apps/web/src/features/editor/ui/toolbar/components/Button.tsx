import type { ReactNode } from 'react'
import { useMenuContext } from './Menu'
import { ToolbarShortcutBadge } from './ShortcutBadge'
import { useToolbarContext } from '../context/ToolbarContext'

interface ToolbarButtonProps {
  active?: boolean
  onClick?: () => void
  children: ReactNode
  title?: string
  label?: string
  shortcut?: string[]
  className?: string
}

/** Toolbar button. Renders as dropdown item when inside Menu.Items context. */
export function ToolbarButton({
  active = false,
  onClick,
  children,
  title,
  label,
  shortcut,
  className,
}: ToolbarButtonProps) {
  // Hooks must run unconditionally and in the same order on every render —
  // call them up front, then branch the JSX below.
  const menuCtx = useMenuContext()
  const { state } = useToolbarContext()
  const isCompact = state.variant === 'compact'

  // Inside Menu dropdown — render as item row
  if (menuCtx) {
    return (
      <button
        type="button"
        onClick={() => {
          onClick?.()
          menuCtx.closeMenu()
        }}
        className={`
          flex items-center gap-3 px-4 py-1.5 rounded-full w-full transition-colors duration-200 cursor-pointer
          ${active
            ? 'text-primary [&_svg]:fill-current'
            : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
          }
        `}
      >
        {children}
        {label && <span className="text-sm whitespace-nowrap">{label}</span>}
        {shortcut && <ToolbarShortcutBadge keys={shortcut} active={active} />}
      </button>
    )
  }

  // Standalone — active state lifts the icon and reveals a dot just below.
  // Compact variant shrinks button + icons (used in AI-active default state).
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`
        relative flex items-center justify-center rounded-full transition-[width,height,color,background-color] duration-300 cursor-pointer
        ${isCompact ? 'w-8 h-5 [&_svg]:!w-3.5 [&_svg]:!h-3.5' : 'w-8 h-8'}
        ${active ? 'text-primary [&_svg]:fill-current' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'}
        ${className ?? ''}
      `}
    >
      <span
        className={`flex items-center transition-transform duration-200 ${active && !isCompact ? '-translate-y-0.5' : ''}`}
      >
        {children}
      </span>
      {!isCompact && (
        <span
          className={`absolute left-1/2 -translate-x-1/2 top-[calc(50%+10px)] w-1 h-1 rounded-full bg-current pointer-events-none transition-all duration-150 ${
            active ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
          }`}
        />
      )}
    </button>
  )
}
