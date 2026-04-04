import type { ReactNode } from 'react'
import { usePanelContext } from '../context/PanelContext'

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
    border: '0.5px solid var(--glass-border)',
    borderRadius: 12,
  }

  return (
    <aside
      className={`fixed ${isLeft ? 'left-2' : 'right-2'} top-[38px] bottom-2 flex flex-col z-40`}
      style={style}
    >
      {children}
    </aside>
  )
}
