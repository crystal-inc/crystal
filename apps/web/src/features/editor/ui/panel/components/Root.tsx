import type { ReactNode } from 'react';
import { usePanelContext } from '../context/PanelContext';

interface PanelRootProps {
  children: ReactNode;
}

/** Floating rounded side panel over a full-bleed canvas. */
export function PanelRoot({ children }: PanelRootProps) {
  const { state } = usePanelContext();

  if (state.collapsed) return null;

  const isLeft = state.side === 'left';

  // Uniform 8px float on every side. macOS traffic-light clearance is deferred
  // (web has no window chrome); a later pass will handle the desktop build.
  const style: React.CSSProperties = {
    width: state.width,
    top: 8,
    bottom: 8,
    [isLeft ? 'left' : 'right']: 8,
  };

  return (
    <aside
      className='fixed flex flex-col z-40 overflow-hidden  rounded-2xl bg-white'
      style={style}
    >
      {children}
    </aside>
  );
}
