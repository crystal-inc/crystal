import type { InputProgram } from '../program.ts';
import type { AutomationProfile } from '../../runtime/automationProfile.ts';
import { requireNativePointerCommand } from '../../../../services/nativeRuntime/pointerCommands.ts';
import { currentWebTopLevelContext } from './webContext.ts';

export interface InputProgramTransport {
  readonly key: 'web-bidi' | 'macos-native-pointer' | 'macos-w3c';
  readonly validate?: (program: InputProgram) => void;
  perform(
    program: InputProgram,
    attempt?: InputReleaseFailureAttempt,
  ): Promise<void>;
  readonly beginHeld?: (
    program: InputProgram,
    attempt?: InputReleaseFailureAttempt,
  ) => Promise<HeldInputProgram>;
}

export interface HeldInputProgram {
  release(): Promise<void>;
}

export function createHeldInputReleaseHandle(
  releaseAll: () => Promise<void>,
): HeldInputProgram {
  let releasePromise: Promise<void> | undefined;
  const release = (): Promise<void> => {
    releasePromise ??= Promise.resolve().then(releaseAll);
    return releasePromise;
  };
  return Object.freeze({ release });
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
  consumeNativeDispatchLog(): readonly string[] | undefined;
}

const ATTEMPT_FAILURES = new WeakMap<
  InputReleaseFailureAttempt,
  AttemptFailureState
>();
const ATTEMPT_NATIVE_DISPATCH_LOGS = new WeakMap<
  InputReleaseFailureAttempt,
  readonly string[]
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
    super('Input perform and release both failed', { cause: performFailure });
    this.name = 'InputPerformAndReleaseError';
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
    consumeNativeDispatchLog(): readonly string[] | undefined {
      const diagnostics = ATTEMPT_NATIVE_DISPATCH_LOGS.get(attempt);
      ATTEMPT_NATIVE_DISPATCH_LOGS.delete(attempt);
      return diagnostics;
    },
  });
  return attempt;
}

export function recordNativeDispatchLog(
  attempt: InputReleaseFailureAttempt,
  diagnostics: readonly string[],
): void {
  ATTEMPT_NATIVE_DISPATCH_LOGS.set(attempt, [...diagnostics]);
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

/** Forward cleanup evidence from an inner transport without running cleanup again. */
export function forwardInputReleaseFailureEvidence(
  attempt: InputReleaseFailureAttempt,
  thrown: unknown,
  evidence: InputReleaseFailureEvidence,
): void {
  recordReleaseFailure(
    attempt,
    thrown,
    releaseFailureEvidence(evidence.performFailure, evidence.releaseFailure),
  );
}

function hasReferenceIdentity(value: unknown): boolean {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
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

async function releaseWebInputActions(
  driver: WebdriverIO.Browser,
): Promise<void> {
  if (
    typeof driver.browsingContextGetTree !== 'function' ||
    typeof driver.inputReleaseActions !== 'function'
  ) {
    throw new Error('Web input driver cannot release BiDi actions');
  }
  const context = await currentWebTopLevelContext(driver);
  await driver.inputReleaseActions({ context });
}

async function releaseW3cInputActions(
  driver: WebdriverIO.Browser,
): Promise<void> {
  if (typeof driver.releaseActions !== 'function') {
    throw new Error('Input driver cannot release W3C actions');
  }
  await driver.releaseActions();
}

async function releaseNativePointer(
  driver: WebdriverIO.Browser,
): Promise<void> {
  requireNativePointerCommand(driver, 'crystalReleaseNativePointer');
  await driver.crystalReleaseNativePointer();
}

async function releaseMac2InputActions(
  driver: WebdriverIO.Browser,
  attempt?: InputReleaseFailureAttempt,
): Promise<void> {
  await performAndReleaseInputActions(
    async () => {
      await releaseW3cInputActions(driver);
    },
    async () => {
      await releaseNativePointer(driver);
    },
    attempt,
  );
}

const RELEASE_ALL_BY_PROFILE: Record<
  AutomationProfile['id'],
  (
    driver: WebdriverIO.Browser,
    attempt?: InputReleaseFailureAttempt,
  ) => Promise<void>
> = {
  'web-chromium': releaseWebInputActions,
  'macos-embedded': releaseNativePointer,
  'macos-mac2': releaseMac2InputActions,
  'ios-appium': releaseW3cInputActions,
  'android-appium': releaseW3cInputActions,
};

export async function releaseAllInputActions(
  automationProfile: Readonly<AutomationProfile>,
  driver: WebdriverIO.Browser,
  attempt?: InputReleaseFailureAttempt,
): Promise<void> {
  await RELEASE_ALL_BY_PROFILE[automationProfile.id](driver, attempt);
}
