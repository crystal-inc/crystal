import type { DesignRunSessionV2 } from '../runtime/designRunSession';
import {
  EMPTY_DESIGN_RUN_DRAFT,
  type DesignRunDraftV2,
} from './designRunDraft';
import type {
  DesignRunEvidenceStateV2,
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from './types';

export interface DesignRunComposerContextV2 {
  startOptions: DesignRunStartOptionsV2 | null;
  startReadiness: Readonly<{
    status: 'LOADING' | 'POLICY_FAILED' | 'DOCUMENT_UNAVAILABLE' | 'READY';
    message: string | null;
  }>;
  evidence: DesignRunEvidenceStateV2;
}

/** Defaults are server recommendations or the only permitted choice; a saved choice is never silently replaced. */
export function resolveDesignRunDraft(
  draft: DesignRunDraftV2,
  options: DesignRunStartOptionsV2 | null,
): DesignRunDraftV2 {
  if (options === null) return draft;
  const { policy, destinations } = options;
  const preferred = policy.recommendedPreferences;
  const choose = (
    saved: string,
    recommended: string | undefined,
    allowed: readonly string[],
  ) =>
    saved ||
    (recommended && allowed.includes(recommended)
      ? recommended
      : allowed.length === 1
        ? allowed[0]
        : '');
  const destination =
    destinations.find((item) => item.destination.kind === 'NEW_ARTBOARD') ??
    (destinations.length === 1 ? destinations[0] : undefined);
  return {
    ...draft,
    destinationId: draft.destinationId || destination?.optionId || '',
    autonomy: choose(
      draft.autonomy,
      preferred?.autonomy,
      policy.autonomyOptions.filter((option) => option !== 'DELEGATED_SCOPED'),
    ),
    latencyPriority: choose(
      draft.latencyPriority,
      preferred?.latencyPriority,
      policy.latencyOptions,
    ),
    requestedDiversity: choose(
      draft.requestedDiversity,
      preferred?.requestedDiversity,
      policy.diversityOptions,
    ),
    explanationDepth: choose(
      draft.explanationDepth,
      preferred?.explanationDepth,
      policy.explanationOptions,
    ),
  };
}

export function designRunDraftRequirements(
  draft: DesignRunDraftV2,
  options: DesignRunStartOptionsV2 | null,
): readonly string[] {
  if (options === null) return [];
  const { policy, destinations } = options;
  return [
    destinations.some((item) => item.optionId === draft.destinationId)
      ? null
      : 'Destination',
    policy.autonomyOptions.some((value) => value === draft.autonomy)
      ? null
      : 'Autonomy',
    policy.latencyOptions.some((value) => value === draft.latencyPriority)
      ? null
      : 'Latency priority',
    policy.diversityOptions.some((value) => value === draft.requestedDiversity)
      ? null
      : 'Diversity',
    policy.explanationOptions.some((value) => value === draft.explanationDepth)
      ? null
      : 'Explanation depth',
  ].filter((value): value is string => value !== null);
}

export interface DesignRunComposerSnapshotV2 {
  readonly draft: DesignRunDraftV2;
  readonly submitting: boolean;
  readonly failure: string | null;
  readonly submittedPrompt: string | null;
  readonly steeringText: string;
}

export interface DesignRunComposerV2 {
  getSnapshot(): DesignRunComposerSnapshotV2;
  subscribe(listener: () => void): () => void;
  updateDraft(patch: Partial<DesignRunDraftV2>): void;
  updateSteeringText(value: string): void;
  submit(): Promise<boolean>;
}

/** One request owner per open document, shared by both entry points and retained when a panel closes. */
export function createDesignRunComposer(
  input: Readonly<{
    session: DesignRunSessionV2;
    context(): DesignRunComposerContextV2;
    start(request: DesignRunStartInputV2): boolean | Promise<boolean>;
    initialDraft?: DesignRunDraftV2;
    onDraftChange?(patch: Partial<DesignRunDraftV2>): void;
  }>,
): DesignRunComposerV2 {
  const listeners = new Set<() => void>();
  let state: DesignRunComposerSnapshotV2 = {
    draft: input.initialDraft ?? EMPTY_DESIGN_RUN_DRAFT,
    submitting: false,
    failure: null,
    submittedPrompt: null,
    steeringText: '',
  };
  const publish = (patch: Partial<DesignRunComposerSnapshotV2>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const updateDraft = (patch: Partial<DesignRunDraftV2>) => {
    publish({ draft: { ...state.draft, ...patch }, failure: null });
    input.onDraftChange?.(patch);
  };
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateDraft,
    updateSteeringText: (steeringText) => publish({ steeringText }),
    async submit() {
      if (state.submitting) return false;
      const context = input.context();
      const draft = resolveDesignRunDraft(state.draft, context.startOptions);
      const prompt = draft.prompt.trim();
      const phase = input.session.getState().phase;
      if (!prompt || !['IDLE', 'FAILED', 'TERMINAL'].includes(phase))
        return false;
      const requirements = designRunDraftRequirements(
        draft,
        context.startOptions,
      );
      if (
        context.startReadiness.status !== 'READY' ||
        context.startOptions === null ||
        requirements.length > 0 ||
        context.evidence.selected.some((item) => item.status !== 'READY')
      ) {
        publish({
          failure:
            context.startReadiness.message ??
            (requirements.length
              ? `Choose available options in Advanced: ${requirements.join(', ')}.`
              : 'Wait for the selected references to finish uploading.'),
        });
        return false;
      }
      const destination = context.startOptions.destinations.find(
        (item) => item.optionId === draft.destinationId,
      );
      if (!destination) return false;
      publish({ submitting: true, failure: null });
      try {
        const accepted = await input.start({
          prompt,
          destination: destination.destination,
          evidenceIds: context.evidence.selected.map((item) => item.evidenceId),
          autonomy: draft.autonomy as DesignRunStartInputV2['autonomy'],
          latencyPriority:
            draft.latencyPriority as DesignRunStartInputV2['latencyPriority'],
          requestedDiversity:
            draft.requestedDiversity as DesignRunStartInputV2['requestedDiversity'],
          explanationDepth:
            draft.explanationDepth as DesignRunStartInputV2['explanationDepth'],
        });
        if (!accepted) {
          publish({
            failure:
              'This request could not start. Your prompt has been kept so you can try again.',
          });
          return false;
        }
        if (state.draft.prompt === draft.prompt) updateDraft({ prompt: '' });
        publish({ submittedPrompt: prompt, steeringText: '' });
        return true;
      } catch (error) {
        publish({
          failure:
            error instanceof Error
              ? error.message
              : 'Unable to start. Please try again.',
        });
        return false;
      } finally {
        publish({ submitting: false });
      }
    },
  };
}
