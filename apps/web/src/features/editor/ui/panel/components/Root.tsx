import type { ReactNode } from 'react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { usePanelContext } from '../context/PanelContext';

interface PanelRootProps {
  children: ReactNode;
}

/** Floating rounded side panel over a full-bleed canvas. */
export function PanelRoot({ children }: PanelRootProps) {
  const { state } = usePanelContext();

  if (state.collapsed) return null;

  const isLeft = state.side === 'left';

  // 8px float top/bottom; the side inset is `state.offset` (default 8) so the
  // left panel can be pushed right to clear the icon rail. macOS traffic-light
  // clearance is deferred (web has no window chrome); a later pass handles desktop.
  const style: React.CSSProperties = {
    width: state.width,
    top: 8,
    bottom: 8,
    [isLeft ? 'left' : 'right']: state.offset,
  };

  const aside = (
    <aside
      className='fixed flex flex-col z-40 overflow-hidden rounded-2xl'
      style={style}
    >
      {children}
    </aside>
  );

  // `ownGlass: false` → a plain transparent shell; a shared glass tray sits
  // behind it. Otherwise the panel is its own frosted glass card.
  return state.ownGlass ? <Glass>{aside}</Glass> : aside;
}
