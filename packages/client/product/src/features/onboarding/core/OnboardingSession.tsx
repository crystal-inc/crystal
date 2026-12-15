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
import type {
  McpClientConfiguration,
  McpSetupChoice,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { McpClientSetupHost } from '@/platform';
import {
  CompleteOnboardingSchema,
  EMPTY_ONBOARDING_ANSWERS,
  type CompleteOnboarding,
  type OnboardingAnswers,
  type OnboardingState,
} from '@repo/api-contracts';
import {
  isAgentStep,
  isQuestionStep,
  onboardingFlowSteps,
  resumablePending,
  withAnswer,
  type DeviceSetupStatus,
  type OnboardingFlowStep,
} from './onboardingFlow';
import { onboardingAnswerOf } from '../onboarding.definition';
import type {
  OnboardingDraftStore,
  PendingOnboarding,
} from './onboardingDraftStore';

/** The device's part of the flow, while this device still has its setup to do. */
export interface DeviceSetupSession {
  readonly setup: McpClientSetupHost;
  /** Record the device's choice; an automatic one answers what each chosen app did. */
  record(choice: McpSetupChoice): Promise<readonly McpClientConfiguration[]>;
  /** A choice was recorded during this flow. */
  readonly recorded: boolean;
}

export interface OnboardingSessionValue {
  /** The account's questionnaire is part of this flow; without it, only the device's setup runs. */
  readonly questions: boolean;
  readonly device: DeviceSetupSession | null;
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
  /**
   * Leave the account's questions with whatever has been answered and go on to the steps after
   * them (Connect AI, the device's setup); with none after them, finish ("Skip questions").
   */
  skipQuestions(): void;
  /**
   * Leave the agent steps (Connect agents, Connect MCP) and go on to the steps after them; with
   * none after them, finish, recording "later" for a device setup left without a choice
   * ("Skip agents").
   */
  skipAgents(): void;
  /** Finish now with whatever has been answered. */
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
  device = UNAVAILABLE_DEVICE,
  onComplete,
  draftStore,
  children,
}: {
  readonly pending: PendingOnboarding | null;
  readonly connectAvailable: boolean;
  readonly device?: DeviceSetupInput;
  readonly onComplete: (
    command: CompleteOnboarding,
  ) => Promise<OnboardingState>;
  readonly draftStore?: OnboardingDraftStore;
  readonly children: ReactNode;
}) {
  const session = useSessionValue(
    pending,
    connectAvailable,
    device,
    onComplete,
    draftStore,
  );
  return (
    <OnboardingSessionContext value={session}>
      {children}
    </OnboardingSessionContext>
  );
}

/** What the boundary knows about the device's setup. */
export interface DeviceSetupInput {
  readonly status: DeviceSetupStatus;
  readonly setup: McpClientSetupHost | null;
  /** A development replay: leaving it records nothing. */
  readonly replay?: boolean;
  /** The device's choice is recorded: the flow no longer needs its steps. */
  readonly settled: () => void;
}

const UNAVAILABLE_DEVICE: DeviceSetupInput = {
  status: 'unavailable',
  setup: null,
  settled: () => undefined,
};

/** The device-only flow keeps no answers; this stands in for the account's pending state. */
const DEVICE_ONLY: PendingOnboarding = {
  status: 'pending',
  version: 1,
  revision: 0,
  currentStep: 'role',
  answers: { ...EMPTY_ONBOARDING_ANSWERS },
};

interface SessionState {
  readonly key: string | null;
  readonly pending: PendingOnboarding | null;
  readonly current: OnboardingFlowStep;
  readonly reached: number;
  /** A device choice was recorded during this flow. */
  readonly recorded: boolean;
}

function initialState(
  pending: PendingOnboarding | null,
  devicePending: boolean,
  steps: readonly OnboardingFlowStep[],
  draftStore: OnboardingDraftStore | undefined,
): SessionState {
  if (!pending)
    return devicePending
      ? {
          key: 'device',
          pending: DEVICE_ONLY,
          current: steps[0]!,
          reached: 0,
          recorded: false,
        }
      : {
          key: null,
          pending: null,
          current: steps[0]!,
          reached: 0,
          recorded: false,
        };
  const resumed = resumablePending(draftStore?.load(pending) ?? pending);
  const current = resumed.currentStep as OnboardingFlowStep;
  return {
    key: `${pending.version}:${pending.revision}`,
    pending: resumed,
    current,
    reached: Math.max(0, steps.indexOf(current)),
    recorded: false,
  };
}

function useSessionValue(
  incoming: PendingOnboarding | null,
  connectAvailable: boolean,
  device: DeviceSetupInput,
  onComplete: (command: CompleteOnboarding) => Promise<OnboardingState>,
  draftStore: OnboardingDraftStore | undefined,
): OnboardingSessionValue | null {
  const devicePending = device.status === 'pending' && device.setup !== null;
  const [session, setSession] = useState(() =>
    initialState(
      incoming,
      devicePending,
      onboardingFlowSteps({
        questions: incoming !== null,
        connect: connectAvailable,
        device: device.status,
      }),
      draftStore,
    ),
  );
  // A device choice recorded in this flow keeps its steps until the flow ends, so recording it on
  // the last step never reshuffles the flow under the reader.
  const deviceStatus: DeviceSetupStatus =
    session.recorded && device.status === 'done' ? 'pending' : device.status;
  const questions = incoming !== null;
  const steps = useMemo(
    () =>
      onboardingFlowSteps({
        questions,
        connect: connectAvailable,
        device: deviceStatus,
      }),
    [questions, connectAvailable, deviceStatus],
  );
  const incomingKey = incoming
    ? `${incoming.version}:${incoming.revision}`
    : devicePending
      ? 'device'
      : null;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `lock` guards one finish at a time; `recordedNow` is read by a finish that runs from the same
  // render as the recording (the step's last button). Both belong to one server state.
  const flags = useRef({ key: incomingKey, lock: false, recordedNow: false });
  const sessionFlags = () => {
    if (flags.current.key !== incomingKey)
      flags.current = { key: incomingKey, lock: false, recordedNow: false };
    return flags.current;
  };
  let live = session;
  if (session.key !== incomingKey) {
    // A different server state (another account, a completion), or the device's setup arriving
    // or ending on its own: start from it.
    live = initialState(incoming, devicePending, steps, draftStore);
    setSession(live);
    setSaving(false);
    setError(null);
  }
  const state = live.pending;
  if (!state) return null;
  const { reached, recorded } = live;
  // A step can leave the flow under the reader (the device's setup ended elsewhere): stay on its
  // last step rather than on one that is no longer there.
  const current = steps.includes(live.current)
    ? live.current
    : steps[steps.length - 1]!;
  const update = (patch: Partial<SessionState>) =>
    setSession((value) => ({ ...value, ...patch }));

  const persist = (
    next: PendingOnboarding,
    patch: Partial<SessionState> = {},
  ) => {
    update({ ...patch, pending: next });
    // Only the account's questionnaire has a draft; the device's setup keeps none.
    if (questions) draftStore?.save(next);
  };
  // Leaving without a choice is "later": the setup is done on this device either way.
  const recordLater = async () => {
    if (
      devicePending &&
      !device.replay &&
      !sessionFlags().recordedNow &&
      !live.recorded
    )
      await device.setup!.apply({ mode: 'later' });
  };
  const releaseDevice = () => {
    if (devicePending || sessionFlags().recordedNow || live.recorded)
      device.settled();
  };
  const finishWith = async (snapshot: PendingOnboarding) => {
    if (sessionFlags().lock) return;
    sessionFlags().lock = true;
    setSaving(true);
    setError(null);
    if (!questions) {
      try {
        await recordLater();
        releaseDevice();
      } catch {
        setError('Could not save your setup. Please try again.');
        sessionFlags().lock = false;
        setSaving(false);
      }
      return;
    }
    const track = bindProductTracker();
    // The device's record must never hold the account back: a failed one asks again later.
    await recordLater().catch(() => undefined);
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
      // In the same turn as the completion, so the flow ends at once rather than shrinking to
      // the device's steps for a moment.
      releaseDevice();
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
      sessionFlags().lock = false;
      setSaving(false);
    }
  };
  const advance = (snapshot: PendingOnboarding) => {
    const index = steps.indexOf(current);
    const following = steps[index + 1];
    // Connect AI as the last step is counted with the completion instead.
    if (
      questions &&
      (isQuestionStep(current) || (current === 'connect_ai' && following))
    )
      trackProduct({
        type: 'onboarding.step',
        step: current,
        status: 'succeeded',
      });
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

  /** Leave the run of steps the current one belongs to; with nothing after it, finish. */
  const skipPast = (inRun: (step: OnboardingFlowStep) => boolean) => {
    if (saving) return;
    const index = steps.findIndex(
      (step, position) => position > steps.indexOf(current) && !inRun(step),
    );
    if (index < 0) {
      void finishWith(state);
      return;
    }
    persist(state, {
      current: steps[index]!,
      reached: Math.max(reached, index),
    });
  };

  const value: OnboardingSessionValue = {
    questions,
    device: devicePending
      ? {
          setup: device.setup!,
          recorded,
          async record(choice) {
            const results = await device.setup!.apply(choice);
            sessionFlags().recordedNow = true;
            update({ recorded: true });
            return results;
          },
        }
      : null,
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
    skipQuestions() {
      skipPast(isQuestionStep);
    },
    skipAgents() {
      skipPast(isAgentStep);
    },
    finish() {
      if (!saving) void finishWith(state);
    },
  };
  return value;
}
