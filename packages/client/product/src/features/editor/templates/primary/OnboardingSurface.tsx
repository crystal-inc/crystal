import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  RIGHT_PANEL_OFFSET,
  TITLEBAR_LEADING_OFFSET,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { OnboardingCanvas } from '@/features/onboarding/ui/OnboardingCanvasView';
import { OnboardingTasks } from '@/features/onboarding/ui/OnboardingTasks';
import { OnboardingStepTabs } from './OnboardingStepTabs';
import { OnboardingToolBars } from './OnboardingToolBars';

/**
 * The account's onboarding: a step in the product between signing up and using it, drawn in the
 * editor's own clothes (its frame, the titlebar whose tabs are the steps, the Tasks card where the
 * left column sits, a canvas and a tools row) with no document behind any of it. Finishing it
 * leaves for wherever the reader was going, the dashboard for a new account.
 *
 * The frame is the editor's (`AppShell.WorkSurfaceFrame`), so the shell does not move when
 * the onboarding hands over to an editor. There is no page here, so the canvas fills it: no page
 * header.
 */
export function OnboardingSurface({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <AppShell.Frame aria-label='Onboarding' className='bg-app-shell'>
      <div
        className='absolute z-0 overflow-hidden'
        style={{
          top: APP_SHELL_BAR_HEIGHT,
          left: WORK_SURFACE_GUTTER,
          right: WORK_SURFACE_GUTTER,
          bottom: WORK_SURFACE_GUTTER,
          borderRadius: WORK_SURFACE_CORNER_RADIUS,
        }}
      >
        <OnboardingCanvas />
        <div
          className='pointer-events-none absolute z-40'
          style={{ left: RIGHT_PANEL_OFFSET, top: RIGHT_PANEL_OFFSET }}
        >
          <OnboardingTasks />
        </div>
        <div
          className='pointer-events-none absolute inset-x-0 flex justify-center [&>*]:pointer-events-auto'
          style={{
            bottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom))`,
          }}
        >
          <OnboardingToolBars session={session} />
        </div>
      </div>
      <AppShell.Main
        className='pointer-events-none'
        style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
      >
        <div className='flex min-w-0 flex-1 flex-col'>
          <AppShell.TopBar>
            <div
              className='flex h-full min-w-0 flex-1 items-center'
              data-editor-canvas-titlebar
              style={{
                // The offset is a `calc()`, so the sum has to be one too.
                paddingLeft: `calc(${WORK_SURFACE_GUTTER}px + ${TITLEBAR_LEADING_OFFSET})`,
              }}
            >
              {/* Where the editor names its file: a plain label, since
                      there is no file to switch to yet. */}
              <span className='flex h-[30px] shrink-0 items-center px-1.5 text-[13px] leading-5 font-medium text-app-ink'>
                {session.questions ? 'Onboarding' : 'Setup'}
              </span>
              <div className='pointer-events-auto ml-4 h-full min-w-0 flex-1'>
                <OnboardingStepTabs session={session} />
              </div>
            </div>
          </AppShell.TopBar>
          <div className='flex min-h-0 min-w-0 flex-1'>
            <AppShell.WorkSurfaceFrame leftInset={WORK_SURFACE_GUTTER} />
          </div>
        </div>
      </AppShell.Main>
    </AppShell.Frame>
  );
}
