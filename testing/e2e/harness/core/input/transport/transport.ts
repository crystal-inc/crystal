import {
  INPUT_PROGRAM_ADAPTER_CAPABILITIES,
  inputAdapterKey,
  type InputAdapterKey,
} from '../../runtime/adapters.ts';
import {
  actionFailure,
  recordAction,
  type PhysicalGestureName,
} from '../actionTrace.ts';
import {
  encodeW3cHeldInputProgram,
  encodeW3cInputProgram,
  type W3cInputSource,
} from '../encoding/w3c.ts';
import { isNativeEmbeddedInputProgram } from '../encoding/nativePointer.ts';
import {
  requiredCapabilities,
  type InputProgram,
  type InputAction,
} from '../program.ts';
import {
  createInputReleaseFailureAttempt,
  type HeldInputProgram,
  type InputReleaseFailureAttempt,
  type InputProgramTransport,
} from './lifecycle.ts';
import { createMacosEmbeddedInputTransport } from './macosEmbedded.ts';
import { createMacosInputTransport } from './macos.ts';
import { createMac2InputTransport } from './mac2.ts';
import type { E2ETarget } from '../../runtime/target.ts';
import type { AutomationProfile } from '../../runtime/automationProfile.ts';
import { createWebInputTransport } from './web.ts';

type ProgramInputAdapterKey = Extract<
  InputAdapterKey,
  'web-bidi' | 'macos-native-pointer' | 'macos-w3c'
>;

type InputProgramTransportFactory = (
  driver: WebdriverIO.Browser,
) => InputProgramTransport;

export class UnsupportedMixedInputTransportError extends Error {
  readonly programId: string;

  constructor(programId: string) {
    super(
      `Unsupported mixed embedded input transport for program ${JSON.stringify(programId)}: native pointer input cannot be combined with unsupported keyboard or wheel actions`,
    );
    this.name = 'UnsupportedMixedInputTransportError';
    this.programId = programId;
  }
}

const PROGRAM_TRANSPORTS = Object.freeze({
  'web-bidi': createWebInputTransport,
  'macos-native-pointer': createMacosEmbeddedInputTransport,
  'macos-w3c': createMacosInputTransport,
} satisfies Record<ProgramInputAdapterKey, InputProgramTransportFactory>);

function isProgramInputAdapterKey(
  key: InputAdapterKey,
): key is ProgramInputAdapterKey {
  return Object.hasOwn(PROGRAM_TRANSPORTS, key);
}

/**
 * `held` marks a program whose still-depressed buttons and keys the TRANSPORT
 * releases — see {@link isNativeEmbeddedInputProgram}.
 */
export function createInputProgramTransport(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  program: InputProgram,
  driver: WebdriverIO.Browser,
  { held = false }: { readonly held?: boolean } = {},
): InputProgramTransport {
  const capabilities = requiredCapabilities(program);
  if (capabilities.length === 0) {
    throw new Error(
      `Input program ${JSON.stringify(program.id)} requires no capabilities`,
    );
  }

  if (
    (automationProfile.id === 'macos-embedded' ||
      (automationProfile.id === 'macos-mac2' &&
        !capabilities.includes('scrollWheel'))) &&
    isNativeEmbeddedInputProgram(program, { held })
  ) {
    return createMacosEmbeddedInputTransport(
      driver,
      automationProfile.id === 'macos-mac2'
        ? 'screen-points'
        : 'viewport-css-pixels',
    );
  }
  if (
    automationProfile.id === 'macos-embedded' &&
    capabilities.includes('pointer') &&
    capabilities.includes('scrollWheel')
  ) {
    throw new UnsupportedMixedInputTransportError(program.id);
  }

  const adapterKeys = new Set<InputAdapterKey>();
  for (const capability of capabilities) {
    adapterKeys.add(
      inputAdapterKey(
        target,
        automationProfile,
        INPUT_PROGRAM_ADAPTER_CAPABILITIES[capability],
      ),
    );
  }

  if (adapterKeys.size !== 1) {
    if (
      automationProfile.id === 'macos-embedded' &&
      adapterKeys.has('macos-native-pointer') &&
      adapterKeys.has('macos-w3c')
    ) {
      throw new UnsupportedMixedInputTransportError(program.id);
    }
    throw new Error(
      `Input program ${JSON.stringify(program.id)} requires a single program transport, but resolved ${adapterKeys.size} different input adapter keys`,
    );
  }

  const key = adapterKeys.values().next().value;
  if (key === undefined) throw new Error('Unreachable empty adapter key set');
  if (!isProgramInputAdapterKey(key)) {
    throw new Error(
      `Input adapter ${JSON.stringify(key)} has no program transport for input program ${JSON.stringify(program.id)}`,
    );
  }

  if (key === 'macos-w3c' && automationProfile.id === 'macos-mac2') {
    return createMac2InputTransport(driver);
  }
  return PROGRAM_TRANSPORTS[key](driver);
}

export function beginInputProgram(
  transport: InputProgramTransport,
  program: InputProgram,
): Promise<HeldInputProgram> {
  const beginHeld = transport.beginHeld;
  if (beginHeld === undefined) {
    throw new Error(
      `Input transport ${JSON.stringify(transport.key)} cannot hold input program ${JSON.stringify(program.id)}`,
    );
  }
  const attempt = createInputReleaseFailureAttempt();
  const trace = inputProgramTrace(
    transport,
    program,
    encodeW3cHeldInputProgram(program),
  );
  return beginHeld(program, attempt).then(
    (held) => {
      try {
        const nativeDispatchLog = attempt.consumeNativeDispatchLog();
        recordAction({
          ...trace,
          outcome: 'succeeded',
          ...(nativeDispatchLog === undefined ? {} : { nativeDispatchLog }),
        });
      } catch {
        // Diagnostics must never hide the lease that owns depressed input.
      }
      return held;
    },
    (error: unknown) => {
      recordInputProgramFailure(trace, attempt, error);
      throw error;
    },
  );
}

const PHYSICAL_GESTURES: Readonly<Record<string, PhysicalGestureName>> =
  Object.freeze({
    'move-pointer': 'movePointer',
    click: 'click',
    'double-click': 'doubleClick',
    'right-click': 'rightClick',
    'long-press': 'longPress',
    drag: 'drag',
    'drag-through': 'drag',
    'drag-and-cancel': 'drag',
    'held-drag': 'drag',
    wheel: 'wheel',
  });

function physicalGesture(id: string): PhysicalGestureName | 'sequence' {
  return PHYSICAL_GESTURES[id] ?? 'sequence';
}

function programDuration(program: InputProgram): number {
  return program.ticks.reduce(
    (durationMs, tick) => durationMs + tick.durationMs,
    0,
  );
}

function programGeometry(program: InputProgram) {
  const geometry: Array<{ readonly x: number; readonly y: number }> = [];
  for (const tick of program.ticks) {
    for (const action of tick.actions) {
      if (
        (action.device === 'pointer' && action.type === 'pointerMove') ||
        action.device === 'wheel'
      ) {
        geometry.push({ x: action.x, y: action.y });
      }
    }
  }
  return geometry;
}

function keyLabel(
  action: Extract<InputAction, Readonly<{ device: 'key' }>>,
): string {
  return action.kind === 'physicalKey' ? action.key : action.character;
}

function programHeldKeys(program: InputProgram) {
  const heldKeys: string[] = [];
  const seen = new Set<string>();
  for (const tick of program.ticks) {
    for (const action of tick.actions) {
      if (action.device !== 'key' || action.type !== 'keyDown') continue;
      const label = keyLabel(action);
      if (!seen.has(label)) {
        seen.add(label);
        heldKeys.push(label);
      }
    }
  }
  return heldKeys;
}

function inputProgramTrace(
  transport: InputProgramTransport,
  program: InputProgram,
  sources: readonly W3cInputSource[],
) {
  return {
    id: program.id,
    gesture: physicalGesture(program.id),
    transport: transport.key,
    sources,
    geometry: programGeometry(program),
    durationMs: programDuration(program),
    heldKeys: programHeldKeys(program),
  } as const;
}

function recordInputProgramFailure(
  trace: ReturnType<typeof inputProgramTrace>,
  attempt: InputReleaseFailureAttempt,
  error: unknown,
): void {
  try {
    const nativeDispatchLog = attempt.consumeNativeDispatchLog();
    const releaseEvidence = attempt.consume(error);
    recordAction({
      ...trace,
      outcome: 'failed',
      ...(nativeDispatchLog === undefined ? {} : { nativeDispatchLog }),
      error: actionFailure(releaseEvidence?.performFailure ?? error),
      ...(releaseEvidence === undefined
        ? {}
        : { cleanupError: actionFailure(releaseEvidence.releaseFailure) }),
    });
  } catch {
    // Failure diagnostics must never replace the primary driver error.
  }
}

/** Trace exactly one semantic program at its whole-request execution boundary. */
export async function performInputProgram(
  transport: InputProgramTransport,
  program: InputProgram,
): Promise<void> {
  const attempt = createInputReleaseFailureAttempt();
  const trace = inputProgramTrace(
    transport,
    program,
    encodeW3cInputProgram(program),
  );

  try {
    await transport.perform(program, attempt);
    const nativeDispatchLog = attempt.consumeNativeDispatchLog();
    recordAction({
      ...trace,
      outcome: 'succeeded',
      ...(nativeDispatchLog === undefined ? {} : { nativeDispatchLog }),
    });
  } catch (error: unknown) {
    recordInputProgramFailure(trace, attempt, error);
    throw error;
  }
}
