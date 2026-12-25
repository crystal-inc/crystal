import { type ReactNode } from 'react';
import { cn } from '../../../utils/cn';
import { useInputContext } from '../context';

interface DragLabelProps {
  children: ReactNode;
  htmlFor?: string;
  cursor?: string;
}

export function DragLabel({ children, htmlFor, cursor }: DragLabelProps) {
  const { state, actions } = useInputContext();
  // The cursor tracks whether a drag can DO anything, not merely whether one is
  // wired up: `Provider` refuses to start a scrub on a MIXED field (there is no
  // value to scrub from), so advertising `ew-resize` there would promise a
  // gesture that silently does nothing. The refusal itself stays in `Provider`.
  // This is the affordance following it, not a second copy of the rule.
  const canScrub = !state.readOnly && !state.mixed;
  const props = {
    onPointerDown: state.readOnly ? undefined : actions.startScrub,
    className: cn(
      // Quieter than the value, which starts on one line under every label.
      'flex min-w-3 shrink-0 select-none items-center text-app-label-muted',
      canScrub && 'cursor-ew-resize',
    ),
    style: canScrub && cursor ? { cursor } : undefined,
  };

  return htmlFor === undefined ? (
    <span {...props}>{children}</span>
  ) : (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  );
}
