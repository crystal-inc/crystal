import {
  OnboardingStateSchema,
  type OnboardingState,
} from '@repo/api-contracts';
import { z } from 'zod';

export type PendingOnboarding = Extract<OnboardingState, { status: 'pending' }>;
export interface OnboardingDraftStore {
  load(initialState: PendingOnboarding): PendingOnboarding;
  save(state: PendingOnboarding): void;
  clear(): void;
}

// An account owns one snapshot. Its questionnaire version and base server
// revision must still match; seven days bounds how long "current" answers live.
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DraftSchema = z
  .object({
    schemaVersion: z.literal(1),
    savedAt: z.number().int().nonnegative(),
    pending: OnboardingStateSchema,
  })
  .strict();

// A draft parked on a step that is no longer asked is still the account's answers;
// the session resumes it at its first unanswered question.
function isValidPending(state: OnboardingState): state is PendingOnboarding {
  return state.status === 'pending';
}

export function createOnboardingDraftStore(
  userId: string,
  options?: {
    getStorage?: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    now?: () => number;
  },
): OnboardingDraftStore {
  const key = `crystal:onboarding-draft:v1:${encodeURIComponent(userId)}`;
  const getStorage = options?.getStorage ?? (() => window.localStorage);
  const now = options?.now ?? Date.now;

  const clear = () => {
    try {
      getStorage().removeItem(key);
    } catch {
      // Storage can be unavailable or blocked; the caller still owns its state.
    }
  };

  return {
    load(initialState) {
      try {
        const serialized = getStorage().getItem(key);
        if (serialized === null) return initialState;
        let parsed: unknown;
        try {
          parsed = JSON.parse(serialized);
        } catch {
          clear();
          return initialState;
        }
        const draft = DraftSchema.safeParse(parsed);
        if (!draft.success || !isValidPending(draft.data.pending)) {
          clear();
          return initialState;
        }
        const { pending, savedAt } = draft.data;
        const age = now() - savedAt;
        if (
          pending.version !== initialState.version ||
          pending.revision !== initialState.revision ||
          age < 0 ||
          age >= DRAFT_TTL_MS
        ) {
          clear();
          return initialState;
        }
        return pending;
      } catch {
        return initialState;
      }
    },
    save(state) {
      try {
        const draft = DraftSchema.safeParse({
          schemaVersion: 1,
          savedAt: now(),
          pending: state,
        });
        if (!draft.success || !isValidPending(draft.data.pending)) return;
        getStorage().setItem(key, JSON.stringify(draft.data));
      } catch {
        // A failed persistence attempt never prevents progress in React state.
      }
    },
    clear,
  };
}
