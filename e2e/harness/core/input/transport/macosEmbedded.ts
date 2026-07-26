import { encodeNativePointerProgram } from "../encoding/nativePointer.ts";
import type { InputProgram } from "../program.ts";
import {
  forwardInputReleaseFailureEvidence,
  recordNativeDispatchLog,
  type InputProgramTransport,
  type InputReleaseFailureAttempt,
} from "./lifecycle.ts";
import { getNativeInputCleanupEvidence } from "../../../../services/nativeInput/GlazeNativeInputService.ts";

function requireNativePointerCommand(driver: WebdriverIO.Browser): void {
  if (typeof driver.glazePerformNativeInput !== "function") {
    throw new Error(
      "Embedded macOS input driver is missing glazePerformNativeInput",
    );
  }
}

export function createMacosEmbeddedInputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return Object.freeze({
    key: "macos-native-pointer" as const,
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      requireNativePointerCommand(driver);
      try {
        const result = await driver.glazePerformNativeInput(
          encodeNativePointerProgram(program),
        );
        if (attempt !== undefined) {
          recordNativeDispatchLog(attempt, result.nativeDispatchLog);
        }
      } catch (error: unknown) {
        if (attempt !== undefined) {
          const evidence = getNativeInputCleanupEvidence(error);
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
