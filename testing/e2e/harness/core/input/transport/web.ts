import {
  createHeldInputReleaseHandle,
  performAndReleaseInputActions,
  type InputReleaseFailureAttempt,
  type InputProgramTransport,
} from './lifecycle.ts';
import {
  encodeW3cHeldInputProgram,
  encodeW3cInputProgram,
  type W3cInputSource,
} from '../encoding/w3c.ts';
import type { InputProgram } from '../program.ts';
import { currentWebTopLevelContext } from './webContext.ts';

function bidiActionsPayload(sources: readonly W3cInputSource[]) {
  return sources.map((source) => {
    switch (source.type) {
      case 'pointer':
        return {
          type: 'pointer' as const,
          id: source.id,
          parameters: source.parameters,
          actions: [...source.actions],
        };
      case 'key':
        return {
          type: 'key' as const,
          id: source.id,
          actions: [...source.actions],
        };
      case 'wheel':
        return {
          type: 'wheel' as const,
          id: source.id,
          actions: [...source.actions],
        };
    }
  });
}

function requireWebInputCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.browsingContextGetTree !== 'function') {
    throw new Error('Web input driver is missing browsingContextGetTree');
  }
  if (typeof driver.inputPerformActions !== 'function') {
    throw new Error('Web input driver is missing inputPerformActions');
  }
  if (typeof driver.inputReleaseActions !== 'function') {
    throw new Error('Web input driver is missing inputReleaseActions');
  }
}

async function topLevelContext(driver: WebdriverIO.Browser): Promise<string> {
  requireWebInputCommands(driver);
  if (driver.isBidi !== true) {
    throw new Error(
      'Web input requires a WebDriver BiDi session; browser.isBidi is not true',
    );
  }
  return currentWebTopLevelContext(driver);
}

export function createWebInputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return Object.freeze({
    key: 'web-bidi' as const,
    async beginHeld(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ) {
      const context = await topLevelContext(driver);
      try {
        await driver.inputPerformActions({
          context,
          actions: bidiActionsPayload(encodeW3cHeldInputProgram(program)),
        });
      } catch (performFailure: unknown) {
        await performAndReleaseInputActions(
          async () => {
            throw performFailure;
          },
          async () => {
            await driver.inputReleaseActions({ context });
          },
          attempt,
        );
      }
      return createHeldInputReleaseHandle(async () => {
        await driver.inputReleaseActions({ context });
      });
    },
    async perform(
      program: InputProgram,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      const context = await topLevelContext(driver);
      await performAndReleaseInputActions(
        async () => {
          await driver.inputPerformActions({
            context,
            actions: bidiActionsPayload(encodeW3cInputProgram(program)),
          });
        },
        async () => {
          await driver.inputReleaseActions({ context });
        },
        attempt,
      );
    },
  });
}
