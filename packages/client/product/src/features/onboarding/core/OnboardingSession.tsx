import {
  bindProductTracker,
  trackProduct,
} from '@/features/product-analytics/core/productAnalytics';
import {
  createContext,
  use,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  CompleteOnboardingSchema,
  type CompleteOnboarding,
  type OnboardingAnswers,
  type OnboardingState,
} from '@repo/api-contracts';
import {
  isQuestionStep,
  onboardingFlowSteps,
  resumablePending,
  withAnswer,
  type OnboardingFlowStep,
} from './onboardingFlow';
import { onboardingAnswerOf } from '../onboarding.definition';
import type {
  OnboardingDraftStore,
  PendingOnboarding,
} from './onboardingDraftStore';

export interface OnboardingSessionValue {
  readonly steps: readonly OnboardingFlowStep[];
  readonly current: OnboardingFlowStep;
  /** The furthest step reached; earlier steps can be revisited. */
  readonly reached: number;
  readonly answers: OnboardingAnswers;
  readonly saving: boolean;
  readonly error: string | null;
  choose(value: string): void;
  /** Continue past the current step once it is answered. */
  next(): void;
  /** Leave the current question unanswered and continue. */
  skipStep(): void;
  goTo(step: OnboardingFlowStep): void;
  /** Finish now with whatever has been answered ("Skip questions", "Set up later"). */
  finish(): void;
}

const OnboardingSessionContext = createContext<OnboardingSessionValue | null>(
  null,
);

/** The running onboarding, or null when the account has none to do. */
export function useOnboardingSession(): OnboardingSessionValue | null {
  return use(OnboardingSessionContext);
}

/**
 * Publishes the onboarding to the editor. `pending` null means nothing to do. The context node
 * is the same element either way, so finishing never remounts the product under it.
 */
export function OnboardingSessionProvider({
  pending,
  connectAvailable,
  onComplete,
  draftStore,
  children,
}: {
  readonly pending: PendingOnboarding | null;
  readonly connectAvailable: boolean;
  readonly onComplete: (
    command: CompleteOnboarding,
  ) => Promise<OnboardingState>;
  readonly draftStore?: OnboardingDraftStore;
  readonly children: ReactNode;
}) {
  const session = useSessionValue(
    pending,
    connectAvailable,
    onComplete,
    draftStore,
  );
  return (
    <OnboardingSessionContext value={session}>
      {children}
    </OnboardingSessionContext>
  );
}

interface SessionState {
  readonly key: string | null;
  readonly pending: PendingOnboarding | null;
  readonly current: OnboardingFlowStep;
  readonly reached: number;
}

function initialState(
  pending: PendingOnboarding | null,
  steps: readonly OnboardingFlowStep[],
  draftStore: OnboardingDraftStore | undefined,
): SessionState {
  if (!pending)
    return { key: null, pending: null, current: steps[0]!, reached: 0 };
  const resumed = resumablePending(draftStore?.load(pending) ?? pending);
  const current = resumed.currentStep as OnboardingFlowStep;
  return {
    key: `${pending.version}:${pending.revision}`,
    pending: resumed,
    current,
    reached: Math.max(0, steps.indexOf(current)),
  };
}

function useSessionValue(
  incoming: PendingOnboarding | null,
  connectAvailable: boolean,
  onComplete: (command: CompleteOnboarding) => Promise<OnboardingState>,
  draftStore: OnboardingDraftStore | undefined,
): OnboardingSessionValue | null {
  const steps = useMemo(
    () => onboardingFlowSteps(connectAvailable),
    [connectAvailable],
  );
  const [session, setSession] = useState(() =>
    initialState(incoming, steps, draftStore),
  );
  const incomingKey = incoming
    ? `${incoming.version}:${incoming.revision}`
    : null;
  let live = session;
  if (session.key !== incomingKey) {
    // A different server state (another account, a completion): start from it.
    live = initialState(incoming, steps, draftStore);
    setSession(live);
  }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const state = live.pending;
  if (!state) return null;
  const { current, reached } = live;
  const update = (patch: Partial<SessionState>) =>
    setSession((value) => ({ ...value, ...patch }));

  const persist = (
    next: PendingOnboarding,
    patch: Partial<SessionState> = {},
  ) => {
    update({ ...patch, pending: next });
    draftStore?.save(next);
  };
  const finishWith = async (snapshot: PendingOnboarding) => {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setError(null);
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
      if (current === 'connect_ai')
        track({
          type: 'onboarding.step',
          step: 'connect_ai',
          status: 'succeeded',
        });
      track({ type: 'onboarding.step', step: 'complete', status: 'succeeded' });
      draftStore?.clear();
      // The query now reads completed; the provider above drops this session.
    } catch {
      if (current === 'connect_ai')
        track({
          type: 'onboarding.step',
          step: 'connect_ai',
          status: 'failed',
        });
      track({ type: 'onboarding.step', step: 'complete', status: 'failed' });
      setError('Could not save your answers. Please try again.');
      lock.current = false;
      setSaving(false);
    }
  };
  const advance = (snapshot: PendingOnboarding) => {
    if (isQuestionStep(current))
      trackProduct({
        type: 'onboarding.step',
        step: current,
        status: 'succeeded',
      });
    const index = steps.indexOf(current);
    const following = steps[index + 1];
    if (!following) {
      void finishWith(snapshot);
      return;
    }
    persist(
      isQuestionStep(following)
        ? { ...snapshot, currentStep: following }
        : snapshot,
      { current: following, reached: Math.max(reached, index + 1) },
    );
  };

  const value: OnboardingSessionValue = {
    steps,
    current,
    reached,
    answers: state.answers,
    saving,
    error,
    choose(value) {
      if (saving || !isQuestionStep(current)) return;
      persist({ ...state, answers: withAnswer(state.answers, current, value) });
    },
    next() {
      if (saving) return;
      if (
        isQuestionStep(current) &&
        onboardingAnswerOf(current, state.answers) === null
      )
        return;
      advance(state);
    },
    skipStep() {
      if (saving) return;
      advance(
        isQuestionStep(current)
          ? { ...state, answers: withAnswer(state.answers, current, null) }
          : state,
      );
    },
    goTo(step) {
      const index = steps.indexOf(step);
      if (saving || index < 0 || index > reached) return;
      persist(isQuestionStep(step) ? { ...state, currentStep: step } : state, {
        current: step,
      });
    },
    finish() {
      if (!saving) void finishWith(state);
    },
  };
  return value;
}
