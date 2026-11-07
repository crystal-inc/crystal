import { DragProvider } from '@repo/ui-kit/list/drag';
import type { OnboardingSessionValue } from '@/features/onboarding/core/OnboardingSession';
import { onboardingStepLabel } from '@/features/onboarding/core/onboardingFlow';
import { EDITOR_TAB_SLOT_CLASS_NAME } from '@/features/editor/core/hooks/useEditorTabDrag';
import { PageTab } from './page-tabs/PageTab';
import './page-tabs/pageTabs.css';

const noop = () => undefined;

/**
 * While the onboarding runs, the titlebar's tabs are its steps: the current step is the tab
 * connected to the canvas, and a step already reached opens again on click. Drawn with the page
 * tab itself, so it is the editor's own strip rather than a lookalike.
 */
export function OnboardingStepTabs({
  session,
}: {
  readonly session: OnboardingSessionValue;
}) {
  return (
    <div className='editor-tab-strip pointer-events-auto h-full w-full min-w-0'>
      <div
        role='tablist'
        aria-label='Onboarding steps'
        className='editor-tab-lane w-full'
      >
        <div className='editor-tab-viewport'>
          {/* The page strip's own row: it lays the cards out side by side. */}
          <div className='editor-tab-row'>
            <DragProvider>
              {session.steps.map((step, index) => {
                const active = step === session.current;
                return (
                  <span
                    key={step}
                    // A step title is longer than a page's, so every tab is wide enough for the longest
                    // one ("How you found us"); the active one's shoulders still need the margin.
                    // Inline, because the strip's unlayered slot width outranks a utility.
                    className={`${EDITOR_TAB_SLOT_CLASS_NAME} h-full ${active ? 'mx-2' : ''}`}
                    style={{ inlineSize: 160 }}
                  >
                    <PageTab
                      id={`onboarding:${step}`}
                      name={onboardingStepLabel(step)}
                      active={active}
                      copyDetached={false}
                      draggable={false}
                      workSurfaceCandidate={active}
                      editing={false}
                      onActivate={() => {
                        if (index <= session.reached) session.goTo(step);
                      }}
                      onStartRename={noop}
                      onRename={noop}
                      onEditComplete={noop}
                    />
                  </span>
                );
              })}
            </DragProvider>
          </div>
        </div>
      </div>
    </div>
  );
}
