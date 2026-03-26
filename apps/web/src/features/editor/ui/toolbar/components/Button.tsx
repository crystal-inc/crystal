import type { ReactNode } from 'react'

interface ToolbarButtonProps {
  active?: boolean
  onClick?: () => void
  children: ReactNode
  title?: string
  className?: string
}

export function ToolbarButton({
  active = false,
  onClick,
  children,
  title,
  className,
}: ToolbarButtonProps) {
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
