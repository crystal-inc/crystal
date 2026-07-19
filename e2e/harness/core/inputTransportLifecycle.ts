import type { InputSequence } from "./inputSequence.js";

export interface InputSequenceTransport {
  readonly key: "web-bidi" | "macos-w3c";
  perform(sequence: InputSequence): Promise<void>;
}

export interface InputReleaseFailureEvidence {
  readonly performFailure: unknown;
  readonly releaseFailure: unknown;
}

const ERROR_RELEASE_FAILURES = new WeakMap<
  Error,
  InputReleaseFailureEvidence
>();

function releaseFailureEvidence(
  performFailure: unknown,
  releaseFailure: unknown,
): InputReleaseFailureEvidence {
  return Object.freeze({ performFailure, releaseFailure });
}

/**
 * Deterministic normalization for a non-Error perform throw when release also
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

/** Safely query dual-failure evidence without reading or mutating `cause`. */
export function inputReleaseFailureEvidence(
  thrown: unknown,
): InputReleaseFailureEvidence | undefined {
  if (thrown instanceof InputPerformAndReleaseError) return thrown.evidence;
  if (thrown instanceof Error) return ERROR_RELEASE_FAILURES.get(thrown);
  return undefined;
}

/** Run one protocol perform attempt and release exactly when it began. */
export async function performAndReleaseInputActions(
  perform: () => Promise<void>,
  release: () => Promise<void>,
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

    if (performFailure instanceof Error) {
      ERROR_RELEASE_FAILURES.set(
        performFailure,
        releaseFailureEvidence(performFailure, releaseFailure),
      );
      throw performFailure;
    }

    throw new InputPerformAndReleaseError(performFailure, releaseFailure);
  }

  if (performFailed) throw performFailure;
}
