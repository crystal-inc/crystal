import {
  performAndReleaseInputActions,
  type InputReleaseFailureAttempt,
  type InputProgramTransport,
} from './lifecycle.ts';
import { encodeW3cInputProgram } from '../encoding/w3c.ts';
import type { InputProgram } from '../program.ts';

function requireMacosInputCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.performActions !== 'function') {
    throw new Error('macOS input driver is missing performActions');
  }
  if (typeof driver.releaseActions !== 'function') {
    throw new Error('macOS input driver is missing releaseActions');
  }
}

export function createMacosInputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return Object.freeze({
    key: 'macos-w3c' as const,
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      requireMacosInputCommands(driver);
      await performAndReleaseInputActions(
        async () => {
          await driver.performActions([...encodeW3cInputProgram(program)]);
        },
        async () => {
          await driver.releaseActions();
        },
        attempt,
      );
    },
  });
}
