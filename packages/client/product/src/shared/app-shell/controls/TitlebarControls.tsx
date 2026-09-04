import type { ComponentPropsWithoutRef } from 'react';
import {
  ArrowRight,
  PanelLeftClose,
  PanelLeftOpen,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import {
  APP_SHELL_BAR_HEIGHT,
  TITLEBAR_CONTROLS_GAP,
  TRAFFIC_LIGHT_RESERVE,
} from '../metrics';
import { TitlebarButton } from './TitlebarButton';
import { BackButton } from './BackButton';

interface TitlebarControlsProps
  extends Omit<ComponentPropsWithoutRef<'div'>, 'children'> {
  /**
   * Whether the row carries the left-panel toggle. A shell with no left panel
   * still wants history, so the two are separable — the toggle is dropped
   * rather than rendered against a panel that is not there.
   */
  sidebarToggle?: boolean;
  /**
   * `floating` parks the row over the traffic-light reserve, which is what a
   * shell with a left panel needs — the panel owns that column and the controls
   * sit on top of it. `inline` makes it an ordinary flex child, for a bar that
   * lays its own leading row out.
   */
  layout?: 'floating' | 'inline';
}

export function TitlebarControls({
  className,
  style,
  sidebarToggle = true,
  layout = 'floating',
  ...props
}: TitlebarControlsProps) {
  const floating = layout === 'floating';
  const {
    state: { leftCollapsed },
    actions: { toggleLeft, back, forward },
  } = useAppShellContext();

  return (
    <div
      role='toolbar'
      aria-label='Window navigation'
      className={cn(
        'pointer-events-auto flex items-center',
        floating && 'absolute top-0 z-50',
        className,
      )}
      style={{
        ...(floating ? { left: TRAFFIC_LIGHT_RESERVE } : null),
        height: APP_SHELL_BAR_HEIGHT,
        gap: TITLEBAR_CONTROLS_GAP,
        ...style,
      }}
      {...props}
    >
      {sidebarToggle ? (
        <TitlebarButton
          label={leftCollapsed ? 'Show sidebar' : 'Hide sidebar'}
          onClick={toggleLeft}
        >
          {leftCollapsed ? (
            <PanelLeftOpen aria-hidden='true' size={16} strokeWidth={1.5} />
          ) : (
            <PanelLeftClose aria-hidden='true' size={16} strokeWidth={1.5} />
          )}
        </TitlebarButton>
      ) : null}
      <BackButton onClick={back} />
      <TitlebarButton label='Forward' onClick={forward}>
        <ArrowRight aria-hidden='true' size={16} strokeWidth={1.5} />
      </TitlebarButton>
    </div>
  );
}
