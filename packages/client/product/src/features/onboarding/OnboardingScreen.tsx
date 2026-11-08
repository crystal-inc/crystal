import {
  trackProduct,
  bindProductTracker,
} from '@/features/product-analytics/core/productAnalytics';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useRef, useState, type FormEvent } from 'react';
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from 'framer-motion';
import {
  getOnboardingSteps,
  CompleteOnboardingSchema,
  type OnboardingAnswers,
  type OnboardingState,
  type OnboardingStep,
  type CompleteOnboarding,
} from '@repo/api-contracts';
import { CrystalMark } from '@/shared/components/CrystalMark';
import { QuestionPanel } from './components/QuestionPanel';
import { onboardingQuestions } from './onboarding.definition';
import { navigateOnboardingDraft } from './core/navigateOnboardingDraft';
import { isOnboardingStepAnswered } from './core/onboardingStep.schema';
import type { OnboardingDraftStore } from './core/onboardingDraftStore';

type Pending = Extract<OnboardingState, { status: 'pending' }>;
const panelVariants = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 16 }),
  visible: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -16 }),
};
/** Answers stay local until the server confirms the final submission. */
export function OnboardingScreen({
  initialState,
  onComplete,
  draftStore,
}: {
  readonly initialState: Pending;
  readonly onComplete: (
    command: CompleteOnboarding,
  ) => Promise<OnboardingState>;
  readonly draftStore?: OnboardingDraftStore;
}) {
  const [state, setState] = useState(
    () => draftStore?.load(initialState) ?? initialState,
  );
  const [direction, setDirection] = useState(1);
  const [submitting, setSubmitting] = useState<'continue' | 'skip' | null>(
    null,
  );
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitLock = useRef(false);
  const reduceMotion = useReducedMotion();
  const draft = state.answers;
  const steps = getOnboardingSteps(draft);
  const index = steps.indexOf(state.currentStep);
  const inactive = submitting !== null || opening;
  const canContinue = isOnboardingStepAnswered(state.currentStep, draft);

  const updateDraft = (answers: OnboardingAnswers) => {
    const next = { ...state, answers };
    setState(next);
    draftStore?.save(next);
  };
  const complete = async (snapshot: Pending, skipped: boolean) => {
    if (submitLock.current || opening) return;
    submitLock.current = true;
    setSubmitting(skipped ? 'skip' : 'continue');
    const track = bindProductTracker();
    try {
      const result = await onComplete(
        CompleteOnboardingSchema.parse({
          version: snapshot.version,
          answers: snapshot.answers,
        }),
      );
      if (result.status !== 'completed')
        throw new Error('onboarding completion was not acknowledged');
      track({
        type: 'onboarding.step',
        step: 'complete',
        status: 'succeeded',
      });
      draftStore?.clear();
      setOpening(true);
    } catch {
      track({
        type: 'onboarding.step',
        step: 'complete',
        status: 'failed',
      });
      setError('Could not save your answers. Please try again.');
    } finally {
      submitLock.current = false;
      setSubmitting(null);
    }
  };
  const navigate = (
    navigation: 'next' | 'back',
    skip = false,
    targetStep?: OnboardingStep,
  ) => {
    if (inactive || submitLock.current) return;
    const result = navigateOnboardingDraft(state, navigation, skip, targetStep);
    if (result.kind === 'unchanged') return;
    trackProduct({
      type: 'onboarding.step',
      step: state.currentStep,
      status: 'succeeded',
    });
    setError(null);
    setDirection(navigation === 'back' ? -1 : 1);
    setState(result.state);
    draftStore?.save(result.state);
    if (result.kind === 'complete') void complete(result.state, skip);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    navigate('next');
  };
  return (
    <main
      aria-label='Get started with Crystal'
      className='auth-screen flex min-h-dvh justify-center bg-app-shell px-6 pt-7 pb-7 text-app-ink sm:pt-14'
    >
      <section className='flex w-full max-w-[456px] flex-col'>
        <CrystalMark solid className='mx-auto size-10 shrink-0 text-app-ink' />
        <nav
          aria-label='Onboarding progress'
          className='mt-3 mb-3 sm:mt-5 sm:mb-4 flex gap-1.5'
        >
          {steps.map((step, position) => (
            <button
              key={step}
              type='button'
              aria-label={`Question ${position + 1}: ${onboardingQuestions[step].title}`}
              aria-current={position === index ? 'step' : undefined}
              disabled={
                inactive ||
                position === index ||
                position > index + 1 ||
                (position === index + 1 && !canContinue)
              }
              onClick={() =>
                navigate(position < index ? 'back' : 'next', false, step)
              }
              className='flex h-5 min-w-0 flex-1 cursor-pointer items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink disabled:cursor-default'
            >
              <span
                aria-hidden='true'
                className={`h-[3px] w-full rounded-full transition-colors ${position <= index ? 'bg-app-ink' : 'bg-border'}`}
              />
            </button>
          ))}
        </nav>
        <LayoutGroup>
          <form
            noValidate
            onSubmit={submit}
            aria-label='Account onboarding'
            aria-busy={submitting !== null}
            className='flex flex-col gap-6'
          >
            <motion.div
              layout={reduceMotion ? false : 'position'}
              transition={{
                layout: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
              }}
              className='relative [@media(min-height:900px)]:min-h-[380px]'
            >
              <AnimatePresence
                initial={false}
                mode='wait'
                custom={reduceMotion ? 0 : direction}
              >
                <motion.div
                  layout={reduceMotion ? false : 'position'}
                  key={state.currentStep}
                  custom={reduceMotion ? 0 : direction}
                  variants={panelVariants}
                  initial='enter'
                  animate='visible'
                  exit='exit'
                  transition={{
                    duration: reduceMotion ? 0 : 0.2,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  <QuestionPanel
                    question={state.currentStep}
                    draft={draft}
                    onChange={updateDraft}
                    disabled={inactive}
                  />
                </motion.div>
              </AnimatePresence>
            </motion.div>
            <motion.div
              layout={reduceMotion ? false : 'position'}
              transition={{
                layout: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
              }}
              className='flex flex-col gap-4'
            >
              {error ? (
                <InlineNotice appearance='surface' severity='error'>
                  {error}
                </InlineNotice>
              ) : null}
              <button
                type='submit'
                disabled={inactive || !canContinue}
                className='h-10 w-full cursor-pointer rounded-lg bg-app-ink px-4 text-[13px] font-medium text-app-shell transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-app-ink disabled:cursor-not-allowed disabled:opacity-60'
              >
                {submitting === 'continue'
                  ? 'Saving…'
                  : opening
                    ? 'Opening Crystal…'
                    : state.currentStep === 'goals'
                      ? 'Start creating'
                      : 'Continue'}
              </button>
              <div className='flex min-h-8 items-center justify-between text-xs text-app-menu'>
                {index > 0 ? (
                  <button
                    type='button'
                    disabled={inactive}
                    onClick={() => navigate('back')}
                    className='cursor-pointer rounded-md px-1 py-2 transition-colors hover:text-app-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink disabled:cursor-wait'
                  >
                    <span aria-hidden='true'>← </span>Back
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type='button'
                  disabled={inactive}
                  onClick={() => navigate('next', true)}
                  className='cursor-pointer rounded-md px-1 py-2 text-app-label-muted transition-colors hover:text-app-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-ink disabled:cursor-wait'
                >
                  Skip
                </button>
              </div>
            </motion.div>
          </form>
        </LayoutGroup>
      </section>
    </main>
  );
}
