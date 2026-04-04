import type { ReactNode } from 'react'
import { usePanelContext } from '../context/PanelContext'

interface PanelRootProps {
  children: ReactNode
}

/** Fixed-position floating panel with subtle glass background. */
export function PanelRoot({ children }: PanelRootProps) {
  const { state } = usePanelContext()

  if (state.collapsed) return null

  const isLeft = state.side === 'left'

  const style: React.CSSProperties = {
    width: state.width,
    background: 'var(--panel-bg)',
    backdropFilter: 'blur(12px) saturate(150%)',
    WebkitBackdropFilter: 'blur(12px) saturate(150%)',
    boxShadow: 'var(--panel-shadow)',
    border: '1px solid var(--panel-border)',
    borderRadius: 12,
  }

  return (
    <aside
      className={`fixed ${isLeft ? 'left-2' : 'right-2'} top-2 bottom-2 flex flex-col z-40 overflow-hidden pt-7`}
      style={style}
    >
      {children}
    </aside>
  )
}
