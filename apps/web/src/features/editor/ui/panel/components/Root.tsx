import type { ReactNode } from 'react'
import { usePanelContext } from '../context/PanelContext'
import { isMacWindowChrome } from '@/shared/utils/platform'

interface PanelRootProps {
  children: ReactNode
}

/** Floating rounded side panel over a full-bleed canvas. */
export function PanelRoot({ children }: PanelRootProps) {
  const { state } = usePanelContext()

  if (state.collapsed) return null

  const isLeft = state.side === 'left'
  // Clear the macOS traffic-light / drag strip (32px) with margin; 8px elsewhere.
  const topInset = isMacWindowChrome() ? 40 : 8

  const style: React.CSSProperties = {
    width: state.width,
    top: topInset,
    bottom: 8,
    [isLeft ? 'left' : 'right']: 8,
    background: 'var(--panel-bg)',
    backdropFilter: 'blur(12px) saturate(150%)',
    WebkitBackdropFilter: 'blur(12px) saturate(150%)',
    border: '1px solid var(--panel-border)',
    borderRadius: 8,
    boxShadow: 'var(--glass-shadow)',
  }

  return (
    <aside
      className="fixed flex flex-col z-40 overflow-hidden"
      style={style}
    >
      {children}
    </aside>
  )
}
