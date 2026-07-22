import {
  performAndReleaseInputActions,
  type InputReleaseFailureAttempt,
  type InputSequenceTransport,
} from "./inputTransportLifecycle.ts";
import type { InputSequence } from "./inputSequence.ts";

function requireMacosInputCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.performActions !== "function") {
    throw new Error("macOS input driver is missing performActions");
  }
  if (typeof driver.releaseActions !== "function") {
    throw new Error("macOS input driver is missing releaseActions");
  }
}

export function createMacosInputTransport(
  driver: WebdriverIO.Browser,
): InputSequenceTransport {
  return Object.freeze({
    key: "macos-w3c" as const,
    async perform(
      sequence: InputSequence,
      attempt?: InputReleaseFailureAttempt,
    ): Promise<void> {
      requireMacosInputCommands(driver);
      await performAndReleaseInputActions(
        async () => {
          await driver.performActions([...sequence.sources]);
        },
        async () => {
          await driver.releaseActions();
        },
        attempt,
      );
    },
  });
}
