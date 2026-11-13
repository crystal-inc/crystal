import { Tooltip } from '@repo/ui-kit/overlays';
import { ChevronLeft } from '@repo/ui-kit/icons';
import { TITLEBAR_LEADING_OFFSET } from '../metrics';

/** The Home chevron starts immediately after the window's own controls. */
export const DASHBOARD_BACK_BUTTON_LEADING_OFFSET = TITLEBAR_LEADING_OFFSET;

const DASHBOARD_BACK_BUTTON_CLASS_NAME =
  'flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-foreground-secondary transition-[color,background-color,transform] hover:bg-app-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30';

export function DashboardBackButton({ onClick }: { onClick(): void }) {
  return (
    <Tooltip label='Go to dashboard'>
      <button
        type='button'
        aria-label='Go to dashboard'
        className={DASHBOARD_BACK_BUTTON_CLASS_NAME}
        onClick={onClick}
      >
        <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.75} />
      </button>
    </Tooltip>
  );
}
