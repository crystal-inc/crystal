import type { ComponentPropsWithoutRef } from 'react';
import {
  ArrowLeft,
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

type TitlebarControlsProps = Omit<ComponentPropsWithoutRef<'div'>, 'children'>;

export function TitlebarControls({
  className,
  style,
  ...props
}: TitlebarControlsProps) {
  const {
    state: { leftCollapsed },
    actions: { toggleLeft, back, forward },
  } = useAppShellContext();

  return (
    <div
      role='toolbar'
      aria-label='Window navigation'
      className={cn(
        'pointer-events-auto absolute top-0 z-50 flex items-center',
        className,
      )}
      style={{
        left: TRAFFIC_LIGHT_RESERVE,
        height: APP_SHELL_BAR_HEIGHT,
        gap: TITLEBAR_CONTROLS_GAP,
        ...style,
      }}
      {...props}
    >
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
      <TitlebarButton label='Back' onClick={back}>
        <ArrowLeft aria-hidden='true' size={16} strokeWidth={1.5} />
      </TitlebarButton>
      <TitlebarButton label='Forward' onClick={forward}>
        <ArrowRight aria-hidden='true' size={16} strokeWidth={1.5} />
      </TitlebarButton>
    </div>
  );
}
