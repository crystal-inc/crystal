import { browser } from '@wdio/globals';

import { recordArtifactError } from '../../reporting/failureArtifacts/state.ts';

export interface WaitUntilValueOptions {
  readonly description: string;
  readonly timeout?: number;
  readonly interval?: number;
}

export type WaitObservation<Value> =
  | { readonly kind: 'value'; readonly value: Value }
  | { readonly kind: 'retryable'; readonly error: unknown };

export function observedValue<Value>(value: Value): WaitObservation<Value> {
  return Object.freeze({ kind: 'value', value });
}

export function retryableObservation(error: unknown): WaitObservation<never> {
  return Object.freeze({ kind: 'retryable', error });
}

function observedValueText(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return observedValueText(error);
}

export async function waitUntilValue<Value>(
  observe: () => Promise<WaitObservation<Value>>,
  matches: (value: Value) => boolean,
  options: WaitUntilValueOptions,
): Promise<Value> {
  if (options.description.trim().length === 0) {
    throw new Error('Observable wait requires a non-empty description');
  }

  const result: {
    current:
      | { readonly kind: 'pending' }
      | { readonly kind: 'matched'; readonly value: Value }
      | { readonly kind: 'fatal'; readonly error: unknown };
  } = { current: { kind: 'pending' } };
  let lastObserved = '<none>';
  let lastRetryableError: string | undefined;
  const timeoutMessage = `Timed out waiting for ${options.description}`;

  try {
    await browser.waitUntil(
      async () => {
        try {
          const observation = await observe();
          if (observation.kind === 'retryable') {
            lastRetryableError = errorText(observation.error);
            return false;
          }

          lastObserved = observedValueText(observation.value);
          if (!matches(observation.value)) return false;
          result.current = { kind: 'matched', value: observation.value };
          return true;
        } catch (error: unknown) {
          result.current = { kind: 'fatal', error };
          return true;
        }
      },
      {
        ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
        ...(options.interval === undefined
          ? {}
          : { interval: options.interval }),
        timeoutMsg: timeoutMessage,
      },
    );
  } catch (error: unknown) {
    const timeoutContext =
      options.timeout === undefined ? 'default' : `${options.timeout}ms`;
    if (!(error instanceof Error) || error.message !== timeoutMessage) {
      const driverFailure = new Error(
        `Observable wait for ${options.description} failed (timeout ${timeoutContext})`,
        { cause: error },
      );
      recordArtifactError('observable-wait', driverFailure);
      throw new Error(`Observable wait for ${options.description} failed`, {
        cause: error,
      });
    }
    const retryableSuffix =
      lastRetryableError === undefined
        ? ''
        : `; last retryable error: ${lastRetryableError}`;
    const timeoutError = new Error(
      `Timed out waiting for ${options.description} (timeout ${timeoutContext}); last observed: ${lastObserved}${retryableSuffix}`,
      { cause: error },
    );
    recordArtifactError('observable-wait', timeoutError);
    throw timeoutError;
  }

  if (result.current.kind === 'fatal') throw result.current.error;
  if (result.current.kind === 'matched') return result.current.value;
  throw new Error(
    `Observable wait for ${options.description} completed without a terminal result; last observed: ${lastObserved}`,
  );
}

/**
 * Generic "poll until this predicate holds" built on the same explicit
 * value/retryable/fatal engine as `waitUntilValue` — it inherits the identical
 * timeout, driver/session-failure, and artifact-capture behavior. A thrown
 * predicate is fatal (a programming error), never a silent retry.
 */
export async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  options: WaitUntilValueOptions,
): Promise<void> {
  await waitUntilValue(
    async () => observedValue(await predicate()),
    (satisfied) => satisfied,
    options,
  );
}
