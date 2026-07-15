import { browser } from "@wdio/globals";

export interface WaitUntilValueOptions {
  readonly description: string;
  readonly timeout?: number;
  readonly interval?: number;
}

export type WaitObservation<Value> =
  | { readonly kind: "value"; readonly value: Value }
  | { readonly kind: "retryable"; readonly error: unknown };

export function observedValue<Value>(value: Value): WaitObservation<Value> {
  return Object.freeze({ kind: "value", value });
}

export function retryableObservation(error: unknown): WaitObservation<never> {
  return Object.freeze({ kind: "retryable", error });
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
    throw new Error("Observable wait requires a non-empty description");
  }

  const result: {
    current:
      | { readonly kind: "pending" }
      | { readonly kind: "matched"; readonly value: Value }
      | { readonly kind: "fatal"; readonly error: unknown };
  } = { current: { kind: "pending" } };
  let lastObserved = "<none>";
  let lastRetryableError: string | undefined;
  const timeoutMessage = `Timed out waiting for ${options.description}`;

  try {
    await browser.waitUntil(
      async () => {
        try {
          const observation = await observe();
          if (observation.kind === "retryable") {
            lastRetryableError = errorText(observation.error);
            return false;
          }

          lastObserved = observedValueText(observation.value);
          if (!matches(observation.value)) return false;
          result.current = { kind: "matched", value: observation.value };
          return true;
        } catch (error: unknown) {
          result.current = { kind: "fatal", error };
          return true;
        }
      },
      {
        timeout: options.timeout,
        interval: options.interval,
        timeoutMsg: timeoutMessage,
      },
    );
  } catch (error: unknown) {
    if (!(error instanceof Error) || error.message !== timeoutMessage) {
      throw new Error(`Observable wait for ${options.description} failed`, {
        cause: error,
      });
    }
    const retryableSuffix =
      lastRetryableError === undefined
        ? ""
        : `; last retryable error: ${lastRetryableError}`;
    throw new Error(
      `Timed out waiting for ${options.description}; last observed: ${lastObserved}${retryableSuffix}`,
      { cause: error },
    );
  }

  if (result.current.kind === "fatal") throw result.current.error;
  if (result.current.kind === "matched") return result.current.value;
  throw new Error(
    `Observable wait for ${options.description} completed without a terminal result; last observed: ${lastObserved}`,
  );
}
