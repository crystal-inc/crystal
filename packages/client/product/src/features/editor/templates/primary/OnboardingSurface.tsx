import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  CONTROL_ROW_INSET,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
  type AppShellContextValue,
} from '@/shared/app-shell';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { EDITOR_BACK_BUTTON_LEADING_OFFSET } from '@/features/editor/ui/status/EditorBackButton';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { OnboardingCanvas } from '@/features/onboarding/ui/OnboardingCanvasView';
import { OnboardingTasks } from '@/features/onboarding/ui/OnboardingTasks';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
} from './page-tabs/PageTabWorkSurfaceBridge';
import { OnboardingStepTabs } from './OnboardingStepTabs';
import { OnboardingToolBars } from './OnboardingToolBars';
import { TOP_BAR_SEPARATOR_CLASS_NAME } from './topBarStyles';

const PANE_INSETS = {
  top: WORK_SURFACE_PANE_INSET,
  right: WORK_SURFACE_PANE_INSET,
  bottom: WORK_SURFACE_PANE_INSET,
  left: WORK_SURFACE_PANE_INSET,
};
const SHELL_STATE: AppShellContextValue['state'] = {
  leftCollapsed: true,
  rightCollapsed: true,
};
const noop = () => {};
const SHELL_ACTIONS: AppShellContextValue['actions'] = {
  toggleLeft: noop,
  toggleRight: noop,
  back: noop,
  forward: noop,
};
const SHELL_META = {};

/**
 * The account's onboarding: a step in the product between signing up and using it, drawn in the
 * editor's own clothes — its frame, the titlebar whose tabs are the steps, the Tasks card where the
 * left column sits, a canvas and a tools row — with no document behind any of it. Finishing it
 * leaves for wherever the reader was going, the dashboard for a new account.
 *
 * The frame is the editor loading surface's (`EditorLoadingSurface`), so the shell does not move
 * when the onboarding hands over to the dashboard or an editor.
 */
export function OnboardingSurface({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <AppShell.Provider
      state={SHELL_STATE}
      actions={SHELL_ACTIONS}
      meta={SHELL_META}
    >
      <AppShell.Frame aria-label='Onboarding' className='bg-app-shell'>
        <div
          className='absolute z-0 overflow-hidden'
          style={{
            top: APP_SHELL_BAR_HEIGHT,
            left: WORK_SURFACE_GUTTER,
            right: WORK_SURFACE_GUTTER,
            bottom: WORK_SURFACE_GUTTER,
            borderRadius: WORK_SURFACE_TRAY_RADIUS,
            background: PANE_TRAY_FILL,
          }}
        >
          <div
            className='absolute overflow-hidden'
            style={{
              inset: WORK_SURFACE_PANE_INSET,
              borderRadius: WORK_SURFACE_CORNER_RADIUS,
              boxShadow: 'var(--app-split-pane-shadow)',
            }}
          >
            <OnboardingCanvas />
            <div
              className='pointer-events-none absolute z-40'
              style={{ left: CONTROL_ROW_INSET, top: CONTROL_ROW_INSET }}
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
        </div>
        <AppShell.Main
          className='pointer-events-none'
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          <PageTabWorkSurfaceBridge
            frameCornerRadius={WORK_SURFACE_TRAY_RADIUS}
            canvasColor={PANE_TRAY_FILL}
          >
            <div className='flex min-w-0 flex-1 flex-col'>
              <AppShell.TopBar>
                <div
                  className='flex h-full min-w-0 flex-1 items-center'
                  data-editor-canvas-titlebar
                  style={{
                    // The offset is a `calc()`, so the sum has to be one too.
                    paddingLeft: `calc(${WORK_SURFACE_GUTTER}px + ${EDITOR_BACK_BUTTON_LEADING_OFFSET})`,
                  }}
                >
                  {/* Where the editor names its file: a plain label, since
                      there is no file to switch to yet. */}
                  <span className='flex h-[30px] shrink-0 translate-y-px items-center px-1.5 text-label font-medium text-foreground'>
                    {session.questions ? 'Onboarding' : 'Setup'}
                  </span>
                  <div
                    role='separator'
                    aria-orientation='vertical'
                    className={`pointer-events-none ml-3 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
                  />
                  {/* As in the editor: the strip's 12px paint gutter plus
                      this margin puts the first tab 18px from the separator. */}
                  <div className='pointer-events-auto ml-1.5 h-full min-w-0 flex-1'>
                    <OnboardingStepTabs session={session} />
                  </div>
                </div>
              </AppShell.TopBar>
              <div className='flex min-h-0 min-w-0 flex-1'>
                <PageTabConnectedWorkSurfaceFrame
                  contentInset={PANE_INSETS}
                  leftInset={WORK_SURFACE_GUTTER}
                />
              </div>
            </div>
          </PageTabWorkSurfaceBridge>
        </AppShell.Main>
      </AppShell.Frame>
    </AppShell.Provider>
  );
}
