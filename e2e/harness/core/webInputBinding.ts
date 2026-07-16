import type {
  InputBinding,
  InputSource,
  PointerInputSource,
} from "./inputBinding.js";

function toBidiSource(source: InputSource) {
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
}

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
  source: InputSource,
): Promise<void> {
  let primaryError: unknown;
  let performFailed = false;

  try {
    await driver.inputPerformActions({
      context,
      actions: [toBidiSource(source)],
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
    async perform(source: InputSource): Promise<void> {
      const context = await topLevelContext(driver);
      await performAndRelease(driver, context, source);
    },
    async performControlClick(source: PointerInputSource): Promise<void> {
      const context = await topLevelContext(driver);
      await performAndRelease(driver, context, source);
    },
  });
}
