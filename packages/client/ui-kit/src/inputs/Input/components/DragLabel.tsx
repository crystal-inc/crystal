import { type ReactNode, type Ref } from 'react';
import { cn } from '../../../utils/cn';
import { LabelSlotButton } from '../../LabelSlotButton';
import { useInputContext } from '../context';

/** Makes the label slot a button: click (no drag) activates, a drag still scrubs. */
export interface DragLabelActivation {
  readonly ariaLabel: string;
  readonly value?: string;
  /** Shown in the slot on hover, and permanently when `pinned`. */
  readonly glyph: ReactNode;
  readonly pinned?: boolean;
  readonly title?: string;
  readonly onActivate: (anchor: HTMLElement) => void;
}

interface DragLabelProps {
  children?: ReactNode;
  htmlFor?: string;
  activation?: DragLabelActivation;
  /** The activation slot's button, e.g. for a popover it opened to return focus to. */
  triggerRef?: Ref<HTMLButtonElement>;
}

export function DragLabel({ children, htmlFor, activation, triggerRef }: DragLabelProps) {
  const { state, actions } = useInputContext();
  // The cursor tracks whether a drag can DO anything, not merely whether one is
  // wired up: `Provider` refuses to start a scrub on a MIXED field (there is no
  // value to scrub from), so advertising `ew-resize` there would promise a
  // gesture that silently does nothing. The refusal itself stays in `Provider` —
  // this is the affordance following it, not a second copy of the rule.
  const canScrub = !state.readOnly && !state.mixed;

  if (activation) {
    return (
      <LabelSlotButton
        ref={triggerRef}
        ariaLabel={activation.ariaLabel}
        value={activation.value}
        title={activation.title}
        idle={children}
        active={activation.glyph}
        pinned={activation.pinned}
        className={cn('text-foreground-muted', canScrub && 'cursor-ew-resize')}
        onPointerDown={actions.armScrub}
        onClick={(event) => {
          if (actions.resolvePress() !== 'click') return;
          activation.onActivate(event.currentTarget);
        }}
      />
    );
  }

  const props = {
    onPointerDown: state.readOnly ? undefined : actions.startScrub,
    className: cn(
      'text-foreground-muted shrink-0 flex items-center select-none',
      canScrub && 'cursor-ew-resize',
    ),
  };

  if (htmlFor !== undefined) {
    return (
      <label htmlFor={htmlFor} {...props}>
        {children}
      </label>
    );
  }

  return <span {...props}>{children}</span>;
}
