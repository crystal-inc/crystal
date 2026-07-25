import {
  performAndReleaseInputActions,
  type InputReleaseFailureAttempt,
  type InputProgramTransport,
} from "./lifecycle.ts";
import { encodeW3cInputProgram, type W3cInputSource } from "../encoding/w3c.ts";
import type { InputProgram } from "../program.ts";

function bidiActionsPayload(sources: readonly W3cInputSource[]) {
  return sources.map((source) => {
    switch (source.type) {
      case "pointer":
        return {
          type: "pointer" as const,
          id: source.id,
          parameters: source.parameters,
          actions: [...source.actions],
        };
      case "key":
        return {
          type: "key" as const,
          id: source.id,
          actions: [...source.actions],
        };
      case "wheel":
        return {
          type: "wheel" as const,
          id: source.id,
          actions: [...source.actions],
        };
    }
  });
}

function requireWebInputCommands(driver: WebdriverIO.Browser): void {
  if (typeof driver.browsingContextGetTree !== "function") {
    throw new Error("Web input driver is missing browsingContextGetTree");
  }
  if (typeof driver.inputPerformActions !== "function") {
    throw new Error("Web input driver is missing inputPerformActions");
  }
  if (typeof driver.inputReleaseActions !== "function") {
    throw new Error("Web input driver is missing inputReleaseActions");
  }
}

async function topLevelContext(driver: WebdriverIO.Browser): Promise<string> {
  requireWebInputCommands(driver);
  if (driver.isBidi !== true) {
    throw new Error(
      "Web input requires a WebDriver BiDi session; browser.isBidi is not true",
    );
  }

  const { contexts } = await driver.browsingContextGetTree({ maxDepth: 0 });
  if (contexts.length !== 1) {
    throw new Error(
      `Web input requires exactly one top-level browsing context; found ${contexts.length}`,
    );
  }

  const context = contexts[0];
  if (
    context === undefined ||
    typeof context.context !== "string" ||
    context.context.length === 0
  ) {
    throw new Error(
      "Web input requires exactly one top-level browsing context with a valid context id",
    );
  }
  return context.context;
}

export function createWebInputTransport(
  driver: WebdriverIO.Browser,
): InputProgramTransport {
  return Object.freeze({
    key: "web-bidi" as const,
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
