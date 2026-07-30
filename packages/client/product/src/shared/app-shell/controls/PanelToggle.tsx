import type { ButtonHTMLAttributes } from 'react';
import { PanelLeft, PanelRightClose, PanelRightOpen } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { CONTROL_HEIGHT } from '../metrics';

interface PanelToggleProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'onClick' | 'className' | 'style'
> {
  side: 'left' | 'right';
  collapsedLabel?: string;
  expandedLabel?: string;
}

export function PanelToggle({
  side,
  collapsedLabel,
  expandedLabel,
  ...props
}: PanelToggleProps) {
  const { state, actions } = useAppShellContext();
  const collapsed =
    side === 'left' ? state.leftCollapsed : state.rightCollapsed;
  const label = collapsed
    ? (collapsedLabel ?? `Show ${side === 'left' ? 'sidebar' : 'right panel'}`)
    : (expandedLabel ?? `Hide ${side === 'left' ? 'sidebar' : 'right panel'}`);

  return (
    <button
      {...props}
      type='button'
      aria-label={label}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl text-foreground-secondary transition-[color,background-color,transform] hover:text-foreground active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2',
        collapsed
          ? 'bg-app-control hover:bg-app-control-hover'
          : 'bg-app-surface hover:bg-app-surface [box-shadow:var(--app-surface-shadow)]',
      )}
      style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
      onClick={side === 'left' ? actions.toggleLeft : actions.toggleRight}
    >
      {side === 'left' ? (
        <PanelLeft aria-hidden='true' size={16} strokeWidth={1.5} />
      ) : collapsed ? (
        <PanelRightOpen aria-hidden='true' size={16} strokeWidth={1.75} />
      ) : (
        <PanelRightClose aria-hidden='true' size={16} strokeWidth={1.75} />
      )}
    </button>
  );
}
