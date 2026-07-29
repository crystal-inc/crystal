import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, PanelLeft } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { APP_SHELL_BAR_HEIGHT, TRAFFIC_LIGHT_RESERVE } from '../metrics';

interface TitlebarControlsProps extends Omit<
  ComponentPropsWithoutRef<'div'>,
  'children'
> {
  back(): void;
  forward(): void;
}

export function TitlebarControls({
  back,
  forward,
  className,
  style,
  ...props
}: TitlebarControlsProps) {
  const {
    state: { leftCollapsed },
    actions: { toggleLeft },
  } = useAppShellContext();

  return (
    <div
      role='toolbar'
      aria-label='Window navigation'
      className={cn(
        'pointer-events-auto absolute top-0 z-50 flex items-center gap-0.5',
        className,
      )}
      style={{
        left: TRAFFIC_LIGHT_RESERVE,
        height: APP_SHELL_BAR_HEIGHT,
        ...style,
      }}
      {...props}
    >
      <TitlebarButton
        label={leftCollapsed ? 'Show sidebar' : 'Hide sidebar'}
        onClick={toggleLeft}
      >
        <PanelLeft aria-hidden='true' size={16} strokeWidth={1.5} />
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

function TitlebarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      onClick={onClick}
      className='flex size-7 items-center justify-center rounded-[9px] text-foreground-muted transition-[color,background-color] hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
    >
      {children}
    </button>
  );
}
