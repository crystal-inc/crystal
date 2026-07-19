import {
  SEQUENCE_INPUT_ADAPTER_CAPABILITIES,
  inputAdapterKey,
  type InputAdapterKey,
} from "./adapters.js";
import type { InputSequence } from "./inputSequence.js";
import { createMacosInputTransport } from "./macosInputTransport.js";
import type { E2ETarget } from "./target.js";
import { createWebInputTransport } from "./webInputTransport.js";

export type SequenceInputAdapterKey = Extract<
  InputAdapterKey,
  "web-bidi" | "macos-w3c"
>;

export interface InputSequenceTransport {
  readonly key: SequenceInputAdapterKey;
  perform(sequence: InputSequence): Promise<void>;
}

export type InputSequenceTransportFactory = (
  driver: WebdriverIO.Browser,
) => InputSequenceTransport;

export const SEQUENCE_TRANSPORTS = Object.freeze({
  "web-bidi": createWebInputTransport,
  "macos-w3c": createMacosInputTransport,
} satisfies Record<SequenceInputAdapterKey, InputSequenceTransportFactory>);

function isSequenceInputAdapterKey(
  key: InputAdapterKey,
): key is SequenceInputAdapterKey {
  return Object.hasOwn(SEQUENCE_TRANSPORTS, key);
}

function attachCleanupFailure(
  primaryError: unknown,
  cleanupError: unknown,
): void {
  if (!(primaryError instanceof Error)) return;

  const previousCause = primaryError.cause;
  const cause =
    previousCause === undefined
      ? cleanupError
      : new AggregateError(
          [previousCause, cleanupError],
          "Input perform and release diagnostics",
          { cause: previousCause },
        );

  try {
    Object.defineProperty(primaryError, "cause", {
      configurable: true,
      value: cause,
    });
  } catch {
    try {
      Object.defineProperty(primaryError, "inputReleaseFailure", {
        configurable: true,
        value: cleanupError,
      });
    } catch {
      // The original perform failure must remain primary even if a hostile,
      // non-extensible error object cannot retain additional diagnostics.
    }
  }
}

/** Run one protocol perform attempt and release exactly when it began. */
export async function performAndReleaseInputActions(
  perform: () => Promise<void>,
  release: () => Promise<void>,
): Promise<void> {
  let primaryError: unknown;
  let performFailed = false;

  try {
    await perform();
  } catch (error: unknown) {
    performFailed = true;
    primaryError = error;
  }

  try {
    await release();
  } catch (cleanupError: unknown) {
    if (!performFailed) throw cleanupError;
    attachCleanupFailure(primaryError, cleanupError);
  }

  if (performFailed) throw primaryError;
}

export function createInputSequenceTransport(
  target: Readonly<E2ETarget>,
  sequence: InputSequence,
  driver: WebdriverIO.Browser,
): InputSequenceTransport {
  const adapterKeys = new Set<InputAdapterKey>();
  for (const capability of sequence.requiredCapabilities) {
    adapterKeys.add(
      inputAdapterKey(
        target,
        SEQUENCE_INPUT_ADAPTER_CAPABILITIES[capability],
      ),
    );
  }

  if (adapterKeys.size !== 1) {
    throw new Error(
      `Input sequence ${JSON.stringify(sequence.id)} requires a single sequence transport, but resolved ${adapterKeys.size} different input adapter keys`,
    );
  }

  const key = adapterKeys.values().next().value;
  if (key === undefined) {
    throw new Error(
      `Input sequence ${JSON.stringify(sequence.id)} requires a single sequence transport, but declares no capabilities`,
    );
  }
  if (!isSequenceInputAdapterKey(key)) {
    throw new Error(
      `Input adapter ${JSON.stringify(key)} has no sequence transport for input sequence ${JSON.stringify(sequence.id)}`,
    );
  }

  return SEQUENCE_TRANSPORTS[key](driver);
}
