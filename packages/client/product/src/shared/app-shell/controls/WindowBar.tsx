import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { AppShellTopBar } from '../components/TopBar';
import { WORK_SURFACE_GUTTER } from '../metrics';
import { TITLEBAR_SEPARATOR_CLASS_NAME } from '../titlebarStyles';

/** From the container's edge to what leads the row. */
const PAST_EDGE = 12;

/** From what ends the row to the window's edge, as at the end of the editor's titlebar. */
const TRAILING_INSET = 12;

/**
 * The titlebar over the container of the dashboard and Settings, on the shell as the editor's is:
 * the page's controls and, where it has one, the page as a tab (`lead`) past the line that
 * continues the container's edge. Where nothing stands in it, it moves the window.
 */
export function WindowBar({
  lead,
  className,
  style,
  children,
  ...props
}: { lead?: ReactNode } & ComponentProps<'div'>) {
  return (
    <AppShellTopBar>
      <div
        data-tauri-drag-region
        className={cn(
          'pointer-events-auto relative flex h-full min-w-0 flex-1 items-center gap-2',
          className,
        )}
        style={{
          ...style,
          paddingLeft: WORK_SURFACE_GUTTER + PAST_EDGE,
          paddingRight: TRAILING_INSET,
        }}
        {...props}
      >
        {lead ? (
          <>
            <span
              aria-hidden='true'
              className={cn(
                'pointer-events-none absolute',
                TITLEBAR_SEPARATOR_CLASS_NAME,
              )}
              // The container's outline lies half a pixel outside its box.
              style={{ left: WORK_SURFACE_GUTTER - 0.5 }}
            />
            {lead}
          </>
        ) : null}
        {children}
      </div>
    </AppShellTopBar>
  );
}
