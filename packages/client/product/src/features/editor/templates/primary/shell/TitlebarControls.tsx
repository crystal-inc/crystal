import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, PanelLeft } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useNavigation } from '@/navigation/RouterProvider';
import { usePanelsCollapsed } from './PanelsCollapsedContext';
import { TITLEBAR_HEIGHT, TRAFFIC_LIGHT_RESERVE } from './metrics';

interface TitlebarControlsProps {
  /** `absolute` when the cluster rides inside the expanded left panel;
   *  `fixed` when the panel is collapsed and it floats over the shell. */
  position: 'absolute' | 'fixed';
  'data-testid'?: string;
}

/**
 * The sidebar-toggle + back/forward cluster on the desktop titlebar band.
 * Rendered from BOTH shell states (inside the expanded left panel, and floating
 * once it collapses), so it lives here rather than being copied into each.
 *
 * History goes through `useNavigation()` — the host owns the history stack
 * (browser vs. Tauri webview), product code never touches `window.history`.
 */
export function TitlebarControls({
  position,
  'data-testid': testId,
}: TitlebarControlsProps) {
  const { collapsed, toggle } = usePanelsCollapsed();
  const { back, forward } = useNavigation();

  return (
    <div
      data-testid={testId}
      className={cn(
        'pointer-events-auto top-0 z-50 flex items-center gap-0.5',
        position,
      )}
      style={{ left: TRAFFIC_LIGHT_RESERVE, height: TITLEBAR_HEIGHT }}
    >
      <TitlebarButton
        label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
        onClick={toggle}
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
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      onClick={onClick}
      className='flex size-7 items-center justify-center rounded-[9px] text-foreground-muted transition-[color,background-color] hover:bg-editor-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
    >
      {children}
    </button>
  );
}
