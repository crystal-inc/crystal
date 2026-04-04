import type { ReactNode } from 'react'
import { usePanelContext } from '../context/PanelContext'

const isMac = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac')
const DRAG_BAR_HEIGHT = isMac ? 32 : 0
const PANEL_INSET = 8

interface PanelRootProps {
  children: ReactNode
}

/** Fixed-position side panel with glass background. Hidden when collapsed. */
export function PanelRoot({ children }: PanelRootProps) {
  const { state } = usePanelContext()

  if (state.collapsed) return null

  const isLeft = state.side === 'left'

  const style: React.CSSProperties = {
    width: state.width,
    background: 'var(--panel-bg)',
    backdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
    WebkitBackdropFilter: 'blur(var(--glass-blur)) saturate(180%)',
    boxShadow: 'var(--panel-shadow)',
    border: '0.5px solid var(--panel-border)',
    borderRadius: 12,
  }

  return (
    <aside
      className={`fixed ${isLeft ? 'left-2' : 'right-2'} bottom-2 flex flex-col z-40 overflow-hidden`}
      style={{ ...style, top: DRAG_BAR_HEIGHT + PANEL_INSET }}
    >
      {children}
    </aside>
  )
}
