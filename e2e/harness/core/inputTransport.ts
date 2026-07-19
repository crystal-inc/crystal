import {
  SEQUENCE_INPUT_ADAPTER_CAPABILITIES,
  inputAdapterKey,
  type InputAdapterKey,
} from "./adapters.js";
import type { InputSequence } from "./inputSequence.js";
import type { InputSequenceTransport } from "./inputTransportLifecycle.js";
import { createMacosInputTransport } from "./macosInputTransport.js";
import type { E2ETarget } from "./target.js";
import { createWebInputTransport } from "./webInputTransport.js";

type SequenceInputAdapterKey = Extract<
  InputAdapterKey,
  "web-bidi" | "macos-w3c"
>;

type InputSequenceTransportFactory = (
  driver: WebdriverIO.Browser,
) => InputSequenceTransport;

const SEQUENCE_TRANSPORTS = Object.freeze({
  "web-bidi": createWebInputTransport,
  "macos-w3c": createMacosInputTransport,
} satisfies Record<SequenceInputAdapterKey, InputSequenceTransportFactory>);

function isSequenceInputAdapterKey(
  key: InputAdapterKey,
): key is SequenceInputAdapterKey {
  return Object.hasOwn(SEQUENCE_TRANSPORTS, key);
}

export function createInputSequenceTransport(
  target: Readonly<E2ETarget>,
  sequence: InputSequence,
  driver: WebdriverIO.Browser,
): InputSequenceTransport {
  if (sequence.requiredCapabilities.length === 0) {
    throw new Error(
      `Input sequence ${JSON.stringify(sequence.id)} declares no capabilities`,
    );
  }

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
  if (key === undefined) throw new Error("Unreachable empty adapter key set");
  if (!isSequenceInputAdapterKey(key)) {
    throw new Error(
      `Input adapter ${JSON.stringify(key)} has no sequence transport for input sequence ${JSON.stringify(sequence.id)}`,
    );
  }

  return SEQUENCE_TRANSPORTS[key](driver);
}
