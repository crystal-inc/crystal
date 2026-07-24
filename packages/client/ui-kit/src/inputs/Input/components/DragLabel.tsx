import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';
import { useInputContext } from '../context';

interface DragLabelProps {
  children: ReactNode;
  htmlFor?: string;
}

export function DragLabel({ children, htmlFor }: DragLabelProps) {
  const { state, actions } = useInputContext();
  const props = {
    onPointerDown: state.readOnly ? undefined : actions.startScrub,
    className: cn(
      'text-foreground-muted shrink-0 flex items-center select-none',
      !state.readOnly && 'cursor-ew-resize',
    ),
  };

  if (htmlFor !== undefined) {
    return (
      <label htmlFor={htmlFor} {...props}>
        {children}
      </label>
    );
  }

  return (
    <span {...props}>{children}</span>
  );
}
