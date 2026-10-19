import {
  encodeNativeHeldPointerProgram,
  encodeNativePointerProgram,
} from '../encoding/nativePointer.ts';
import type { InputProgram } from '../program.ts';
import {
  createHeldInputReleaseHandle,
  forwardInputReleaseFailureEvidence,
  recordNativeDispatchLog,
  type HeldInputProgram,
  type InputProgramTransport,
  type InputReleaseFailureAttempt,
} from './lifecycle.ts';
import { getNativePointerCleanupEvidence } from '../../../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import type { NativePointerCoordinateSpace } from '../../../../services/nativeRuntime/pointerProtocol.ts';
import { requireNativePointerCommand } from '../../../../services/nativeRuntime/pointerCommands.ts';

async function dispatchNativePointer(
  driver: WebdriverIO.Browser,
  command: 'crystalBeginNativePointer' | 'crystalPerformNativePointer',
  program: InputProgram,
  coordinateSpace: NativePointerCoordinateSpace,
  encode: typeof encodeNativePointerProgram,
  attempt?: InputReleaseFailureAttempt,
): Promise<void> {
  const request = encode(program, coordinateSpace);
  requireNativePointerCommand(driver, command);
  try {
    const result = await driver[command](request);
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
}

export function createMacosEmbeddedInputTransport(
  driver: WebdriverIO.Browser,
  coordinateSpace: NativePointerCoordinateSpace = 'viewport-css-pixels',
): InputProgramTransport {
  return Object.freeze({
    key: 'macos-native-pointer' as const,
    validate(program: InputProgram): void {
      encodeNativePointerProgram(program, coordinateSpace);
    },
    async beginHeld(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<HeldInputProgram> {
      await dispatchNativePointer(
        driver,
        'crystalBeginNativePointer',
        program,
        coordinateSpace,
        encodeNativeHeldPointerProgram,
        attempt,
      );
      return createHeldInputReleaseHandle(async () => {
        requireNativePointerCommand(driver, 'crystalReleaseNativePointer');
        await driver.crystalReleaseNativePointer();
      });
    },
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      await dispatchNativePointer(
        driver,
        'crystalPerformNativePointer',
        program,
        coordinateSpace,
        encodeNativePointerProgram,
        attempt,
      );
    },
  });
}
