import type { ButtonHTMLAttributes } from 'react';
import { Tooltip } from '@repo/ui-kit/overlays';
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  X,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { CONTROL_HEIGHT } from '../metrics';

interface PanelToggleProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'onClick' | 'className' | 'style' | 'title'
> {
  side: 'left' | 'right';
  collapsedLabel?: string;
  expandedLabel?: string;
  /** `plain` is a bare grey glyph with no surface of its own. */
  surface?: 'stateful' | 'raised' | 'plain';
  /** `close` draws an ✕ while the panel is open, for a panel that reads as
   *  dismissed rather than collapsed. */
  glyph?: 'panel' | 'close';
}

export function PanelToggle({
  side,
  collapsedLabel,
  expandedLabel,
  surface = 'stateful',
  glyph = 'panel',
  ...props
}: PanelToggleProps) {
  const { state, actions } = useAppShellContext();
  const collapsed =
    side === 'left' ? state.leftCollapsed : state.rightCollapsed;
  const label = collapsed
    ? (collapsedLabel ?? `Show ${side === 'left' ? 'sidebar' : 'right panel'}`)
    : (expandedLabel ?? `Hide ${side === 'left' ? 'sidebar' : 'right panel'}`);

  const button = (
    <button
      {...props}
      type='button'
      aria-label={label}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-[12px] text-foreground-secondary transition-[color,background-color,transform] hover:text-foreground active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-offset-2',
        surface === 'plain'
          ? 'hover:bg-app-control-hover'
          : surface === 'raised' || !collapsed
            ? 'bg-app-surface hover:bg-app-surface [box-shadow:var(--app-contour-shadow)]'
            : 'bg-app-control hover:bg-app-control-hover',
      )}
      style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
      onClick={side === 'left' ? actions.toggleLeft : actions.toggleRight}
    >
      {glyph === 'close' && !collapsed ? (
        <X aria-hidden='true' size={16} strokeWidth={1.5} />
      ) : side === 'left' ? (
        collapsed ? (
          <PanelLeftOpen aria-hidden='true' size={16} strokeWidth={1.5} />
        ) : (
          <PanelLeftClose aria-hidden='true' size={16} strokeWidth={1.5} />
        )
      ) : collapsed ? (
        <PanelRightOpen aria-hidden='true' size={16} strokeWidth={1.75} />
      ) : (
        <PanelRightClose aria-hidden='true' size={16} strokeWidth={1.75} />
      )}
    </button>
  );
  return <Tooltip label={label}>{button}</Tooltip>;
}
