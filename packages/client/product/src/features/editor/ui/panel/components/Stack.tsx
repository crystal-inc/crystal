import type { ReactNode } from 'react';
import { usePanelContext } from '../context/PanelContext';

export function PanelStack({ children }: { children: ReactNode }) {
  const { state } = usePanelContext();

  return (
    <div
      data-panel-stack
      className='fixed z-40 flex min-h-0 flex-col gap-2 pointer-events-none [&>*]:pointer-events-auto'
      style={{
        width: state.width,
        top: state.topOffset,
        right: state.offset,
        bottom: state.offset,
      }}
    >
      {children}
    </div>
  );
}
