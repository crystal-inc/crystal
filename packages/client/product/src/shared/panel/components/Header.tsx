import type { ReactNode } from 'react'
import { ChevronDown } from '@repo/ui-kit/icons'
import { usePanelContext } from '../context/PanelContext'

interface PanelHeaderProps {
  title?: string
  children?: ReactNode
}

/** Panel header with optional title, action slot, and collapse button. */
export function PanelHeader({ title, children }: PanelHeaderProps) {
  const { actions } = usePanelContext()

  return (
    <div
      className="flex items-center justify-between px-3 py-2 shrink-0"
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      {title && (
        <span className="text-section-label font-medium text-foreground">{title}</span>
      )}

      <div className="flex items-center gap-1 ml-auto">
        {children}

        <button
          type="button"
          onClick={actions.toggle}
          className="p-1 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
          aria-label="Collapse panel"
        >
          <ChevronDown size={12} />
        </button>
      </div>
    </div>
  )
}
