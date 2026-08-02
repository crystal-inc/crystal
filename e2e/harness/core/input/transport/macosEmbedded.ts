import { encodeNativePointerProgram } from "../encoding/nativePointer.ts";
import type { InputProgram } from "../program.ts";
import {
  forwardInputReleaseFailureEvidence,
  recordNativeDispatchLog,
  type InputProgramTransport,
  type InputReleaseFailureAttempt,
} from "./lifecycle.ts";
import { getNativePointerCleanupEvidence } from "../../../../services/nativeRuntime/GlazeNativeRuntimeService.ts";
import type { NativePointerCoordinateSpace } from "../../../../services/nativeRuntime/pointerProtocol.ts";
import { requireNativePointerCommand } from "../../../../services/nativeRuntime/pointerCommands.ts";

export function createMacosEmbeddedInputTransport(
  driver: WebdriverIO.Browser,
  coordinateSpace: NativePointerCoordinateSpace = "viewport-css-pixels",
): InputProgramTransport {
  return Object.freeze({
    key: "macos-native-pointer" as const,
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      requireNativePointerCommand(driver, "glazePerformNativePointer");
      try {
        const result = await driver.glazePerformNativePointer(
          encodeNativePointerProgram(program, coordinateSpace),
        );
        if (attempt !== undefined) {
          recordNativeDispatchLog(attempt, result.nativeDispatchLog);
        }
      } catch (error: unknown) {
        if (attempt !== undefined) {
          const evidence = getNativePointerCleanupEvidence(error);
          if (evidence !== undefined) {
            forwardInputReleaseFailureEvidence(attempt, error, {
              performFailure: evidence.performFailure,
              releaseFailure: evidence.cleanupFailure,
            });
          }
        }
        throw error;
      }
    },
  });
}
