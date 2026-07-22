import {
  SEQUENCE_INPUT_ADAPTER_CAPABILITIES,
  inputAdapterKey,
  type InputAdapterKey,
} from "./adapters.ts";
import {
  actionFailure,
  recordAction,
  type PhysicalGestureName,
} from "./actionTrace.ts";
import type { InputSequence, SequenceInputSource } from "./inputSequence.ts";
import {
  createInputReleaseFailureAttempt,
  type InputSequenceTransport,
} from "./inputTransportLifecycle.ts";
import { createMacosInputTransport } from "./macosInputTransport.ts";
import type { E2ETarget } from "./target.ts";
import { createWebInputTransport } from "./webInputTransport.ts";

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
      inputAdapterKey(target, SEQUENCE_INPUT_ADAPTER_CAPABILITIES[capability]),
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

const PHYSICAL_GESTURES = Object.freeze({
  "move-pointer": "movePointer",
  click: "click",
  "double-click": "doubleClick",
  "right-click": "rightClick",
  "long-press": "longPress",
  drag: "drag",
  "drag-through": "drag",
  "drag-and-cancel": "drag",
  wheel: "wheel",
} satisfies Record<string, PhysicalGestureName>);

function physicalGesture(id: string): PhysicalGestureName | "sequence" {
  const gesture: unknown = Reflect.get(PHYSICAL_GESTURES, id);
  return typeof gesture === "string"
    ? (gesture as PhysicalGestureName)
    : "sequence";
}

function actionDuration(
  action: SequenceInputSource["actions"][number] | undefined,
): number {
  return action !== undefined && "duration" in action ? action.duration : 0;
}

function sequenceDuration(sources: readonly SequenceInputSource[]): number {
  const tickCount = Math.max(
    0,
    ...sources.map((source) => source.actions.length),
  );
  let durationMs = 0;
  for (let tickIndex = 0; tickIndex < tickCount; tickIndex += 1) {
    durationMs += Math.max(
      0,
      ...sources.map((source) => actionDuration(source.actions[tickIndex])),
    );
  }
  return durationMs;
}

function sequenceGeometry(sources: readonly SequenceInputSource[]) {
  const geometry: Array<{ readonly x: number; readonly y: number }> = [];
  const tickCount = Math.max(
    0,
    ...sources.map((source) => source.actions.length),
  );
  for (let tickIndex = 0; tickIndex < tickCount; tickIndex += 1) {
    for (const source of sources) {
      const action = source.actions[tickIndex];
      if (action?.type === "pointerMove" || action?.type === "scroll") {
        geometry.push({ x: action.x, y: action.y });
      }
    }
  }
  return geometry;
}

function sequenceHeldKeys(sources: readonly SequenceInputSource[]) {
  const heldKeys: string[] = [];
  const seen = new Set<string>();
  const keySource = sources.find((source) => source.type === "key");
  for (const action of keySource?.actions ?? []) {
    if (action.type === "keyDown" && !seen.has(action.value)) {
      seen.add(action.value);
      heldKeys.push(action.value);
    }
  }
  return heldKeys;
}

/** Trace exactly one compiled sequence at its whole-request execution boundary. */
export async function performInputSequence(
  transport: InputSequenceTransport,
  sequence: InputSequence,
): Promise<void> {
  const attempt = createInputReleaseFailureAttempt();
  const trace = {
    id: sequence.id,
    gesture: physicalGesture(sequence.id),
    transport: transport.key,
    sources: sequence.sources,
    geometry: sequenceGeometry(sequence.sources),
    durationMs: sequenceDuration(sequence.sources),
    heldKeys: sequenceHeldKeys(sequence.sources),
  } as const;

  try {
    await transport.perform(sequence, attempt);
    recordAction({ ...trace, outcome: "succeeded" });
  } catch (error: unknown) {
    try {
      const releaseEvidence = attempt.consume(error);
      recordAction({
        ...trace,
        outcome: "failed",
        error: actionFailure(releaseEvidence?.performFailure ?? error),
        ...(releaseEvidence === undefined
          ? {}
          : { cleanupError: actionFailure(releaseEvidence.releaseFailure) }),
      });
    } catch {
      // Failure diagnostics must never replace the primary driver error.
    }
    throw error;
  }
}
