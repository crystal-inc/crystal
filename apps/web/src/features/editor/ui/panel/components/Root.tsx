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
    ...(isLeft
      ? { borderRight: '1px solid var(--panel-border)' }
      : { borderLeft: '1px solid var(--panel-border)' }),
  }

  return (
    <aside
      className={`fixed ${isLeft ? 'left-0' : 'right-0'} top-0 h-full flex flex-col z-40 overflow-hidden pt-8`}
      style={style}
    >
      {children}
    </aside>
  )
}
