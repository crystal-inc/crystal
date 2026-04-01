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
    backdropFilter: 'blur(40px) saturate(180%)',
    WebkitBackdropFilter: 'blur(40px) saturate(180%)',
    ...(isLeft
      ? { borderRight: '0.5px solid var(--panel-border)' }
      : { borderLeft: '0.5px solid var(--panel-border)' }),
  }

  return (
    <aside
      className={`fixed top-0 ${isLeft ? 'left-0' : 'right-0'} h-full flex flex-col pt-8 z-40`}
      style={style}
    >
      {children}
    </aside>
  )
}
