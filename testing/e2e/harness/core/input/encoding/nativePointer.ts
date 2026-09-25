import type { InputAction, InputProgram, PointerButton } from '../program.ts';
import {
  createHeldInputProgramPrefix,
  createInputProgram,
  requiredCapabilities,
} from '../program.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  parseNativeHeldPointerProgramRequest,
  parseNativePointerProgramRequest,
  type NativePointerAction,
  type NativePointerButton,
  type NativePointerCoordinateSpace,
  type NativePointerKey,
  type NativePointerModifier,
  type NativePointerProgramRequest,
} from '../../../../services/nativeRuntime/pointerProtocol.ts';

function encodeButton(button: PointerButton): NativePointerButton {
  switch (button) {
    case 'left':
      return 'primary';
    case 'middle':
      return 'auxiliary';
    case 'right':
      return 'secondary';
  }
}

function encodePointerAction(
  action: Extract<InputAction, Readonly<{ device: 'pointer' }>>,
): NativePointerAction {
  if (action.type === 'pointerMove') {
    return {
      type: 'pointerMove',
      x: action.x,
      y: action.y,
    };
  }
  return {
    type: action.type,
    button: encodeButton(action.button),
  };
}

function tryEncodeModifier(key: string): NativePointerModifier | undefined {
  switch (key) {
    case 'Shift':
      return 'shift';
    case 'Control':
      return 'control';
    case 'Alt':
      return 'alt';
    case 'Meta':
      return 'meta';
    default:
      return undefined;
  }
}

function encodePhysicalKey(key: string): NativePointerKey {
  if (key === 'Escape') return 'escape';
  if (key === 'c' || key === 'v' || key === 'x') return key;
  throw new Error(
    `Native pointer input has unsupported capabilities: keyboard; ${JSON.stringify(key)} is not a supported physical key`,
  );
}

export function encodeNativePointerProgram(
  program: InputProgram,
  coordinateSpace: NativePointerCoordinateSpace = 'viewport-css-pixels',
): NativePointerProgramRequest {
  return encodeValidatedNativePointerProgram(
    createInputProgram(program.id, program.ticks),
    coordinateSpace,
    parseNativePointerProgramRequest,
  );
}

export function encodeNativeHeldPointerProgram(
  program: InputProgram,
  coordinateSpace: NativePointerCoordinateSpace = 'viewport-css-pixels',
): NativePointerProgramRequest {
  return encodeValidatedNativePointerProgram(
    createHeldInputProgramPrefix(program.id, program.ticks),
    coordinateSpace,
    parseNativeHeldPointerProgramRequest,
  );
}

function encodeValidatedNativePointerProgram(
  validated: InputProgram,
  coordinateSpace: NativePointerCoordinateSpace,
  parse: (value: unknown) => NativePointerProgramRequest,
): NativePointerProgramRequest {
  const unsupported = requiredCapabilities(validated).filter(
    (capability) => capability !== 'pointer' && capability !== 'keyboard',
  );
  if (unsupported.length > 0) {
    throw new Error(
      `Native pointer input has unsupported capabilities: ${unsupported.join(', ')}`,
    );
  }
  const request = {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    coordinateSpace,
    programId: validated.id,
    ticks: validated.ticks.map((tick) => ({
      durationMs: tick.durationMs,
      actions: tick.actions.map((action) => {
        if (action.device === 'pointer') {
          return encodePointerAction(action);
        }
        if (action.device === 'key' && action.kind === 'physicalKey') {
          const modifier = tryEncodeModifier(action.key);
          if (modifier === undefined) {
            return {
              type: action.type,
              key: encodePhysicalKey(action.key),
            };
          }
          return {
            type:
              action.type === 'keyDown'
                ? ('modifierDown' as const)
                : ('modifierUp' as const),
            modifier,
          };
        }
        throw new Error(
          `Native pointer input cannot encode ${action.device} actions`,
        );
      }),
    })),
  };
  return parse(request);
}

/**
 * Whether the embedded native pointer can carry this pointer-plus-modifier
 * program itself, instead of it being split across two adapters.
 *
 * `held` says which COMPLETENESS the program is claiming, and it has to be the
 * caller's claim rather than something inferred here, because the two shapes
 * are indistinguishable as values: `createHeldInputProgramPrefix` returns the
 * same `{ id, ticks }` an ordinary program does, and only the caller knows it
 * is beginning a gesture whose depressed pointer and keys the transport will
 * own until it releases them.
 *
 * Getting that wrong is not a near miss. A held Option-drag validated as a
 * COMPLETE program fails — it ends with the button and the key still down — so
 * this returned false, the program fell through to per-capability adapter
 * resolution, and an `UnsupportedMixedInputTransportError` was reported for a
 * gesture the native runtime validates (`validate_held`), tracks the pressed
 * modifiers of, and releases (`release_all`) perfectly well.
 */
export function isNativeEmbeddedInputProgram(
  program: InputProgram,
  { held = false }: { readonly held?: boolean } = {},
): boolean {
  const capabilities = requiredCapabilities(program);
  if (
    !capabilities.includes('keyboard') ||
    capabilities.some(
      (capability) => capability !== 'pointer' && capability !== 'keyboard',
    )
  ) {
    return false;
  }
  try {
    if (held) encodeNativeHeldPointerProgram(program);
    else encodeNativePointerProgram(program);
    return true;
  } catch {
    return false;
  }
}
