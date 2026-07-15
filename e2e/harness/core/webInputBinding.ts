import type { InputBinding, PointerStep } from "./inputBinding.js";

const POINTER_SOURCE_ID = "glaze-mouse";

async function topLevelContext(driver: WebdriverIO.Browser): Promise<string> {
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
  if (context === undefined) {
    throw new Error(
      "Web input requires exactly one top-level browsing context; found 0",
    );
  }
  return context.context;
}

async function performAndRelease(
  driver: WebdriverIO.Browser,
  context: string,
  steps: readonly PointerStep[],
): Promise<void> {
  let primaryError: unknown;
  let performFailed = false;

  try {
    await driver.inputPerformActions({
      context,
      actions: [
        {
          type: "pointer",
          id: POINTER_SOURCE_ID,
          parameters: { pointerType: "mouse" },
          actions: [...steps],
        },
      ],
    });
  } catch (error: unknown) {
    performFailed = true;
    primaryError = error;
  }

  try {
    await driver.inputReleaseActions({ context });
  } catch (releaseError: unknown) {
    if (!performFailed) throw releaseError;
  }

  if (performFailed) throw primaryError;
}

export function createWebInputBinding(
  driver: WebdriverIO.Browser,
): InputBinding {
  return Object.freeze({
    async perform(steps: readonly PointerStep[]): Promise<void> {
      const context = await topLevelContext(driver);
      await performAndRelease(driver, context, steps);
    },
  });
}
