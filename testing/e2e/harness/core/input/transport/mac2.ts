import { findAllByAccessibleName } from '../../accessibility/element.ts';
import { MACOS_TARGET } from '../../runtime/target.ts';
import { MACOS_MAC2_PROFILE } from '../../runtime/automationProfile.ts';
import { requireNativeRuntimeCommand } from '../../../../services/nativeRuntime/runtimeCommands.ts';
import type { CanvasPointerStep } from '../../../../services/nativeRuntime/canvasPointerReceipt.ts';
import { actionFailure, recordAction } from '../actionTrace.ts';
import {
  performAndReleaseInputActions,
  type InputProgramTransport,
  type InputReleaseFailureAttempt,
} from './lifecycle.ts';
import { encodeW3cInputProgram } from '../encoding/w3c.ts';
import {
  createInputProgram,
  type InputAction,
  type InputProgram,
  type InputTick,
  type WheelInputAction,
} from '../program.ts';
import { DOUBLE_CLICK_PAUSE_MS } from '../motionProfile.ts';

type Mac2Modifier = 'Shift' | 'Control' | 'Alt' | 'Meta';

interface ModifierEnvelope {
  readonly body: readonly InputTick[];
  readonly flags: number;
}

interface Mac2PointParameters extends Readonly<Record<string, unknown>> {
  readonly x: number;
  readonly y: number;
  readonly keyModifierFlags: number;
}

interface Mac2DragParameters extends Readonly<Record<string, unknown>> {
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
  readonly duration: number;
  readonly keyModifierFlags: number;
}

interface Mac2ScrollParameters extends Readonly<Record<string, unknown>> {
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly keyModifierFlags?: number;
}

type Mac2ExtensionRoute =
  | Readonly<{
      kind: 'extension';
      command:
        | 'macos: click'
        | 'macos: rightClick'
        | 'macos: hover'
        | 'macos: doubleClick';
      parameters: Mac2PointParameters;
    }>
  | Readonly<{
      kind: 'extension';
      command: 'macos: clickAndDrag';
      parameters: Mac2DragParameters;
    }>
  | Readonly<{
      kind: 'extension';
      command: 'macos: scroll';
      parameters: Mac2ScrollParameters;
    }>;

type Mac2Route = Readonly<{ kind: 'w3c' }> | Mac2ExtensionRoute;

/** XCTest clickForDuration hold time; unrelated to canonical pointer movement. */
const MAC2_CLICK_AND_DRAG_HOLD_DURATION_SECONDS = 0.1;

export class UnsupportedMac2MixedInputError extends Error {
  readonly programId: string;
  readonly reason: string;

  constructor(programId: string, reason: string) {
    super(
      `Unsupported Mac2 mixed input program ${JSON.stringify(programId)}: ${reason}`,
    );
    this.name = 'UnsupportedMac2MixedInputError';
    this.programId = programId;
    this.reason = reason;
  }
}

function unsupported(program: InputProgram, reason: string): never {
  throw new UnsupportedMac2MixedInputError(program.id, reason);
}

function isMac2Modifier(key: string): key is Mac2Modifier {
  return (
    key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta'
  );
}

function modifierFlag(key: Mac2Modifier): number {
  switch (key) {
    case 'Shift':
      return 1 << 1;
    case 'Control':
      return 1 << 2;
    case 'Alt':
      return 1 << 3;
    case 'Meta':
      return 1 << 4;
  }
}

function onlyAction(tick: InputTick | undefined): InputAction | undefined {
  return tick?.actions.length === 1 ? tick.actions[0] : undefined;
}

function physicalKeyAction(
  tick: InputTick | undefined,
):
  | Extract<InputAction, Readonly<{ device: 'key'; kind: 'physicalKey' }>>
  | undefined {
  const action = onlyAction(tick);
  return action?.device === 'key' && action.kind === 'physicalKey'
    ? action
    : undefined;
}

function keyLabel(
  action: Extract<InputAction, Readonly<{ device: 'key' }>>,
): string {
  return action.kind === 'physicalKey' ? action.key : action.character;
}

function firstKeyLabel(ticks: readonly InputTick[]): string | undefined {
  for (const tick of ticks) {
    for (const action of tick.actions) {
      if (action.device === 'key') return keyLabel(action);
    }
  }
  return undefined;
}

function unwrapModifierEnvelope(program: InputProgram): ModifierEnvelope {
  const modifiers: Mac2Modifier[] = [];
  let bodyStart = 0;

  while (bodyStart < program.ticks.length) {
    const action = physicalKeyAction(program.ticks[bodyStart]);
    if (action?.type !== 'keyDown') break;
    if (!isMac2Modifier(action.key)) {
      unsupported(
        program,
        `${JSON.stringify(action.key)} is not an XCTest modifier`,
      );
    }
    modifiers.push(action.key);
    bodyStart += 1;
  }

  if (modifiers.length === 0) {
    const label = firstKeyLabel(program.ticks);
    unsupported(
      program,
      label === undefined
        ? 'mixed input has no matched modifier envelope'
        : `key ${JSON.stringify(label)} is not a matched held modifier`,
    );
  }

  let bodyEnd = program.ticks.length;
  for (const modifier of modifiers) {
    bodyEnd -= 1;
    const action = physicalKeyAction(program.ticks[bodyEnd]);
    if (
      action?.type !== 'keyUp' ||
      action.key !== modifier ||
      bodyEnd < bodyStart
    ) {
      unsupported(
        program,
        `modifier ${JSON.stringify(modifier)} is not released in reverse order`,
      );
    }
  }

  const body = program.ticks.slice(bodyStart, bodyEnd);
  const innerKey = firstKeyLabel(body);
  if (innerKey !== undefined) {
    unsupported(
      program,
      `key ${JSON.stringify(innerKey)} appears inside the modifier gesture body`,
    );
  }
  if (body.length === 0) {
    unsupported(program, 'modifier envelope has no gesture body');
  }

  return {
    body,
    flags: modifiers.reduce(
      (flags, modifier) => flags | modifierFlag(modifier),
      0,
    ),
  };
}

type PointerAction = Extract<InputAction, Readonly<{ device: 'pointer' }>>;
type PointerMoveAction = Extract<
  PointerAction,
  Readonly<{ type: 'pointerMove' }>
>;

function pointerAction(tick: InputTick | undefined): PointerAction | undefined {
  const action = onlyAction(tick);
  return action?.device === 'pointer' ? action : undefined;
}

function pointerMove(
  tick: InputTick | undefined,
): PointerMoveAction | undefined {
  const action = pointerAction(tick);
  return action?.type === 'pointerMove' ? action : undefined;
}

function isPointerButton(
  tick: InputTick | undefined,
  type: 'pointerDown' | 'pointerUp',
  button: 'left' | 'right',
): boolean {
  const action = pointerAction(tick);
  return action?.type === type && action.button === button;
}

function isWait(tick: InputTick | undefined, durationMs: number): boolean {
  return (
    tick !== undefined &&
    tick.actions.length === 0 &&
    tick.durationMs === durationMs
  );
}

function pointParameters(
  move: PointerMoveAction,
  keyModifierFlags: number,
): Mac2PointParameters {
  return {
    x: move.x,
    y: move.y,
    keyModifierFlags,
  };
}

function pointerExtensionRoute(
  program: InputProgram,
  envelope: ModifierEnvelope,
): Mac2ExtensionRoute {
  const { body, flags } = envelope;
  const start = body[0] === undefined ? undefined : pointerMove(body[0]);

  if (body.length === 1 && start !== undefined) {
    return {
      kind: 'extension',
      command: 'macos: hover',
      parameters: pointParameters(start, flags),
    };
  }

  if (
    body.length === 3 &&
    start !== undefined &&
    isPointerButton(body[1], 'pointerDown', 'left') &&
    isPointerButton(body[2], 'pointerUp', 'left')
  ) {
    return {
      kind: 'extension',
      command: 'macos: click',
      parameters: pointParameters(start, flags),
    };
  }

  if (
    body.length === 3 &&
    start !== undefined &&
    isPointerButton(body[1], 'pointerDown', 'right') &&
    isPointerButton(body[2], 'pointerUp', 'right')
  ) {
    return {
      kind: 'extension',
      command: 'macos: rightClick',
      parameters: pointParameters(start, flags),
    };
  }

  const end = body[2] === undefined ? undefined : pointerMove(body[2]);
  if (
    body.length === 6 &&
    start !== undefined &&
    isPointerButton(body[1], 'pointerDown', 'left') &&
    isPointerButton(body[2], 'pointerUp', 'left') &&
    isWait(body[3], DOUBLE_CLICK_PAUSE_MS) &&
    isPointerButton(body[4], 'pointerDown', 'left') &&
    isPointerButton(body[5], 'pointerUp', 'left')
  ) {
    return {
      kind: 'extension',
      command: 'macos: doubleClick',
      parameters: pointParameters(start, flags),
    };
  }

  if (
    body.length === 4 &&
    start !== undefined &&
    isPointerButton(body[1], 'pointerDown', 'left') &&
    end !== undefined &&
    isPointerButton(body[3], 'pointerUp', 'left')
  ) {
    return {
      kind: 'extension',
      command: 'macos: clickAndDrag',
      parameters: {
        startX: start.x,
        startY: start.y,
        endX: end.x,
        endY: end.y,
        duration: MAC2_CLICK_AND_DRAG_HOLD_DURATION_SECONDS,
        keyModifierFlags: flags,
      },
    };
  }

  unsupported(
    program,
    'modifier pointer body has no semantically equivalent atomic XCTest gesture',
  );
}

function wheelAction(
  program: InputProgram,
  body: readonly InputTick[],
): WheelInputAction {
  const [tick] = body;
  const action = tick === undefined ? undefined : onlyAction(tick);
  if (
    body.length !== 1 ||
    action?.device !== 'wheel' ||
    action.type !== 'scroll'
  ) {
    unsupported(
      program,
      'wheel input must contain exactly one atomic scroll action',
    );
  }
  return action;
}

function scrollRoute(
  program: InputProgram,
  body: readonly InputTick[],
  keyModifierFlags?: number,
): Mac2ExtensionRoute {
  const action = wheelAction(program, body);
  return {
    kind: 'extension',
    command: 'macos: scroll',
    parameters: {
      x: action.x,
      y: action.y,
      deltaX: action.deltaX,
      deltaY: action.deltaY,
      ...(keyModifierFlags === undefined ? {} : { keyModifierFlags }),
    },
  };
}

function inputDevices(
  program: InputProgram,
): ReadonlySet<InputAction['device']> {
  const devices = new Set<InputAction['device']>();
  for (const tick of program.ticks) {
    for (const action of tick.actions) devices.add(action.device);
  }
  return devices;
}

function routeMac2InputProgram(input: InputProgram): Mac2Route {
  const program = createInputProgram(input.id, input.ticks);
  const devices = inputDevices(program);

  if (devices.size === 1 && (devices.has('pointer') || devices.has('key'))) {
    return { kind: 'w3c' };
  }
  if (devices.size === 1 && devices.has('wheel')) {
    return scrollRoute(program, program.ticks);
  }
  if (devices.has('pointer') && devices.has('wheel')) {
    unsupported(
      program,
      'pointer and wheel actions cannot share one atomic XCTest gesture',
    );
  }
  if (devices.has('pointer') && devices.has('key')) {
    return pointerExtensionRoute(program, unwrapModifierEnvelope(program));
  }
  if (devices.has('wheel') && devices.has('key')) {
    const envelope = unwrapModifierEnvelope(program);
    return scrollRoute(program, envelope.body, envelope.flags);
  }
  unsupported(program, 'input device combination has no Mac2 transport');
}

function requireW3cCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.performActions !== 'function') {
    throw new Error('Mac2 input driver is missing performActions');
  }
  if (typeof driver.releaseActions !== 'function') {
    throw new Error('Mac2 input driver is missing releaseActions');
  }
}

function requireExecuteCommand(driver: WebdriverIO.Browser): void {
  if (typeof driver.execute !== 'function') {
    throw new Error('Mac2 input driver is missing execute');
  }
}

async function beginCanvasPointerReceipt(
  driver: WebdriverIO.Browser,
  program: InputProgram,
): Promise<string | null> {
  // Pure hover and keyboard programs have no physical button completion to acknowledge.
  const steps: CanvasPointerStep[] = [];
  let point: { x: number; y: number } | undefined;
  let buttonDown = false;
  for (const tick of program.ticks)
    for (const action of tick.actions) {
      if (action.device !== 'pointer') return null;
      if (action.type === 'pointerMove') point = action;
      else {
        if (!point) return null;
        // Chorded button transitions emit pointermove instead of pointerdown/up.
        if (action.type === 'pointerDown' && buttonDown) return null;
        buttonDown = action.type === 'pointerDown';
        steps.push({
          phase: action.type === 'pointerDown' ? 'pointerdown' : 'pointerup',
          button:
            action.button === 'left' ? 0 : action.button === 'middle' ? 1 : 2,
          x: point.x,
          y: point.y,
        });
      }
    }
  const durationMs = program.ticks.reduce(
    (total, tick) => total + tick.durationMs,
    0,
  );
  // Mac2's W3C synthesizer accepts at most 300 seconds per complete program.
  if (
    steps.length < 2 ||
    steps.length > 512 ||
    !Number.isSafeInteger(durationMs) ||
    durationMs > 300000
  )
    return null;
  const roots = await findAllByAccessibleName(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    'Canvas',
    driver,
  );
  // No canvas (native menu/chrome), or ambiguous main/side ownership: leave that route alone.
  if (roots.length !== 1) return null;
  const screenRect = await driver.getElementRect(roots[0]!.elementId);
  requireNativeRuntimeCommand(driver, 'crystalCanvasPointerReceipt');
  const receipt = await driver.crystalCanvasPointerReceipt({
    phase: 'begin',
    durationMs,
    screenRect,
    steps,
  });
  return receipt.status === 'armed' ? receipt.token : null;
}

async function performW3cProgram(
  driver: WebdriverIO.Browser,
  program: InputProgram,
  attempt?: InputReleaseFailureAttempt,
): Promise<void> {
  requireW3cCommands(driver);
  const sources = encodeW3cInputProgram(program);
  const receipt = await beginCanvasPointerReceipt(driver, program);
  try {
    await performAndReleaseInputActions(
      async () => {
        await driver.performActions([...sources]);
      },
      async () => {
        await driver.releaseActions();
      },
      attempt,
    );
    if (receipt !== null) {
      requireNativeRuntimeCommand(driver, 'crystalCanvasPointerReceipt');
      await driver.crystalCanvasPointerReceipt({
        phase: 'wait',
        token: receipt,
      });
    }
  } catch (error: unknown) {
    if (receipt !== null) {
      try {
        requireNativeRuntimeCommand(driver, 'crystalCanvasPointerReceipt');
        await driver.crystalCanvasPointerReceipt({
          phase: 'cancel',
          token: receipt,
        });
      } catch {
        // Preserve the original perform/release/receipt failure; the DOM lease also expires.
      }
    }
    throw error;
  }
}

async function performExtension(
  driver: WebdriverIO.Browser,
  route: Mac2ExtensionRoute,
): Promise<void> {
  requireExecuteCommand(driver);
  await driver.execute(route.command, route.parameters);
}

export function createMac2InputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return {
    key: 'macos-w3c',
    validate(program: InputProgram): void {
      routeMac2InputProgram(program);
    },
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      const route = routeMac2InputProgram(program);
      if (route.kind === 'w3c') {
        await performW3cProgram(driver, program, attempt);
        return;
      }
      await performExtension(driver, route);
    },
  };
}

/**
 * Click a control the driver can NAME, rather than a point.
 *
 * The command vocabulary lives here with the rest of the Mac2 transport, so the
 * layers above stay free of driver strings.
 *
 * Recorded in the action trace like every other input, because a failure has to
 * be readable from the evidence: a control activated by name has no coordinates,
 * and stating that is the point — it says where the click went (to an element,
 * not a point) instead of leaving the step missing entirely.
 */
export async function clickMac2ControlById(
  driver: WebdriverIO.Browser,
  elementId: string,
): Promise<void> {
  const trace = {
    id: 'click',
    gesture: 'click',
    transport: 'macos-w3c',
    sources: [],
    geometry: [],
    durationMs: 0,
    heldKeys: [],
  } as const;
  try {
    await driver.execute('macos: click', { elementId });
  } catch (error: unknown) {
    recordAction({
      ...trace,
      outcome: 'failed',
      error: actionFailure(error),
      nativeDispatchLog: [`macos: click ${elementId}`],
    });
    throw error;
  }
  recordAction({
    ...trace,
    outcome: 'succeeded',
    nativeDispatchLog: [`macos: click ${elementId}`],
  });
}
