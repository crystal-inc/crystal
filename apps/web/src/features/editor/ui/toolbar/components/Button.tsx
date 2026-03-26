import type { ReactNode } from 'react'
import { useMenuContext } from './Menu'
import { ToolbarShortcutBadge } from './ShortcutBadge'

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
  const menuCtx = useMenuContext()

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
          flex items-center gap-3 px-4 py-1.5 rounded-full w-full transition-all duration-200 cursor-pointer
          ${active
            ? 'text-primary-foreground'
            : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
          }
        `}
        style={
          active
            ? {
                background: 'var(--primary-gradient)',
                boxShadow: 'var(--primary-shadow)',
              }
            : undefined
        }
      >
        {children}
        {label && <span className="text-sm whitespace-nowrap">{label}</span>}
        {shortcut && <ToolbarShortcutBadge keys={shortcut} active={active} />}
      </button>
    )
  }

  // Standalone — full button with active styling
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`
        flex items-center justify-center w-8 h-8 rounded-full transition-all duration-200 cursor-pointer
        ${active ? 'text-primary-foreground' : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground'}
        ${className ?? ''}
      `}
      style={
        active
          ? {
              background: 'var(--primary-gradient)',
              boxShadow: 'var(--primary-shadow)',
            }
          : undefined
      }
    >
      {children}
    </button>
  )
}
