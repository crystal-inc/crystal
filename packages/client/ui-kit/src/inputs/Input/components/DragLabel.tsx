import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';
import { useInputContext } from '../context';

interface DragLabelProps {
  children: ReactNode;
  htmlFor?: string;
}

export function DragLabel({ children, htmlFor }: DragLabelProps) {
  const { state, actions } = useInputContext();
  // The cursor tracks whether a drag can DO anything, not merely whether one is
  // wired up: `Provider` refuses to start a scrub on a MIXED field (there is no
  // value to scrub from), so advertising `ew-resize` there would promise a
  // gesture that silently does nothing. The refusal itself stays in `Provider` —
  // this is the affordance following it, not a second copy of the rule.
  const props = {
    onPointerDown: state.readOnly ? undefined : actions.startScrub,
    className: cn(
      'text-foreground-muted shrink-0 flex items-center select-none',
      !state.readOnly && !state.mixed && 'cursor-ew-resize',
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
