import { browser } from "@wdio/globals";

export interface WaitUntilValueOptions {
  readonly description: string;
  readonly timeout?: number;
  readonly interval?: number;
}

function observedValueText(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return String(value);
  }
}

export async function waitUntilValue<Value>(
  read: () => Promise<Value>,
  matches: (value: Value) => boolean,
  options: WaitUntilValueOptions,
): Promise<Value> {
  if (options.description.trim().length === 0) {
    throw new Error("Observable wait requires a non-empty description");
  }

  const result: {
    current:
      | { readonly matched: false }
      | { readonly matched: true; readonly value: Value };
  } = { current: { matched: false } };
  let lastObserved = "<none>";
  let evaluationError: unknown;

  try {
    await browser.waitUntil(
      async () => {
        try {
          const value = await read();
          lastObserved = observedValueText(value);
          if (!matches(value)) return false;
          result.current = { matched: true, value };
          return true;
        } catch (error: unknown) {
          evaluationError = error;
          throw error;
        }
      },
      {
        timeout: options.timeout,
        interval: options.interval,
        timeoutMsg: `Timed out waiting for ${options.description}`,
      },
    );
  } catch (error: unknown) {
    if (error === evaluationError) throw error;
    throw new Error(
      `Timed out waiting for ${options.description}; last observed: ${lastObserved}`,
      { cause: error },
    );
  }

  if (!result.current.matched) {
    throw new Error(
      `Observable wait for ${options.description} completed without a matching value; last observed: ${lastObserved}`,
    );
  }
  return result.current.value;
}
