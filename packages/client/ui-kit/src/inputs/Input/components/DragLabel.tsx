import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';
import { useInputContext } from '../context';

export function DragLabel({ children }: { children: ReactNode }) {
  const { state, actions } = useInputContext();

  return (
    <span
      onPointerDown={state.readOnly ? undefined : actions.startScrub}
      className={cn(
        'text-foreground-muted shrink-0 flex items-center select-none',
        !state.readOnly && 'cursor-ew-resize',
      )}
    >
      {children}
    </span>
  );
}
