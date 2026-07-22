import type { InputSequence } from "./inputSequence.ts";

export interface InputSequenceTransport {
  readonly key: "web-bidi" | "macos-w3c";
  perform(
    sequence: InputSequence,
    attempt?: InputReleaseFailureAttempt,
  ): Promise<void>;
}

export interface InputReleaseFailureEvidence {
  readonly performFailure: unknown;
  readonly releaseFailure: unknown;
}

interface AttemptFailureState {
  readonly thrown: unknown;
  readonly evidence: InputReleaseFailureEvidence;
}

export interface InputReleaseFailureAttempt {
  consume(thrown: unknown): InputReleaseFailureEvidence | undefined;
}

const ATTEMPT_FAILURES = new WeakMap<
  InputReleaseFailureAttempt,
  AttemptFailureState
>();

function releaseFailureEvidence(
  performFailure: unknown,
  releaseFailure: unknown,
): InputReleaseFailureEvidence {
  return Object.freeze({ performFailure, releaseFailure });
}

/**
 * Deterministic normalization for a primitive perform throw when release also
 * fails. Both original thrown values remain separately inspectable.
 */
export class InputPerformAndReleaseError extends Error {
  readonly evidence: InputReleaseFailureEvidence;

  constructor(performFailure: unknown, releaseFailure: unknown) {
    super("Input perform and release both failed", { cause: performFailure });
    this.name = "InputPerformAndReleaseError";
    this.evidence = releaseFailureEvidence(performFailure, releaseFailure);
  }
}

export function createInputReleaseFailureAttempt(): InputReleaseFailureAttempt {
  const attempt: InputReleaseFailureAttempt = Object.freeze({
    consume(thrown: unknown): InputReleaseFailureEvidence | undefined {
      const state = ATTEMPT_FAILURES.get(attempt);
      if (state === undefined || !Object.is(state.thrown, thrown)) {
        return undefined;
      }
      ATTEMPT_FAILURES.delete(attempt);
      return state.evidence;
    },
  });
  return attempt;
}

function recordReleaseFailure(
  attempt: InputReleaseFailureAttempt | undefined,
  thrown: unknown,
  evidence: InputReleaseFailureEvidence,
): void {
  if (attempt !== undefined) {
    ATTEMPT_FAILURES.set(attempt, { thrown, evidence });
  }
}

function hasReferenceIdentity(value: unknown): boolean {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

/** Run one protocol perform attempt and release exactly when it began. */
export async function performAndReleaseInputActions(
  perform: () => Promise<void>,
  release: () => Promise<void>,
  attempt?: InputReleaseFailureAttempt,
): Promise<void> {
  let performFailure: unknown;
  let performFailed = false;

  try {
    await perform();
  } catch (error: unknown) {
    performFailed = true;
    performFailure = error;
  }

  try {
    await release();
  } catch (releaseFailure: unknown) {
    if (!performFailed) throw releaseFailure;

    if (hasReferenceIdentity(performFailure)) {
      recordReleaseFailure(
        attempt,
        performFailure,
        releaseFailureEvidence(performFailure, releaseFailure),
      );
      throw performFailure;
    }

    const combined = new InputPerformAndReleaseError(
      performFailure,
      releaseFailure,
    );
    recordReleaseFailure(attempt, combined, combined.evidence);
    throw combined;
  }

  if (performFailed) throw performFailure;
}
