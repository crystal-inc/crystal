import type { InputAction, InputProgram, PointerButton } from "../program.ts";
import { createInputProgram, requiredCapabilities } from "../program.ts";
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePointerAction,
  type NativePointerButton,
  type NativePointerProgramRequest,
} from "../../../../services/nativePointer/protocol.ts";

function encodeButton(button: PointerButton): NativePointerButton {
  switch (button) {
    case "left":
      return "primary";
    case "middle":
      return "auxiliary";
    case "right":
      return "secondary";
  }
}

function encodePointerAction(
  action: Extract<InputAction, Readonly<{ device: "pointer" }>>,
): NativePointerAction {
  if (action.type === "pointerMove") {
    return {
      type: "pointerMove",
      x: action.x,
      y: action.y,
    };
  }
  return {
    type: action.type,
    button: encodeButton(action.button),
  };
}

export function encodeNativePointerProgram(
  program: InputProgram,
): NativePointerProgramRequest {
  const validated = createInputProgram(program.id, program.ticks);
  const unsupported = requiredCapabilities(validated).filter(
    (capability) => capability !== "pointer",
  );
  if (unsupported.length > 0) {
    throw new Error(
      `Native pointer input has unsupported capabilities: ${unsupported.join(", ")}`,
    );
  }

  return {
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    programId: validated.id,
    ticks: validated.ticks.map((tick) => ({
      durationMs: tick.durationMs,
      actions: tick.actions.map((action) => {
        if (action.device !== "pointer") {
          throw new Error(
            `Native pointer input cannot encode ${action.device} actions`,
          );
        }
        return encodePointerAction(action);
      }),
    })),
  };
}
