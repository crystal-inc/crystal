export async function currentWebTopLevelContext(
  driver: WebdriverIO.Browser,
): Promise<string> {
  if (typeof driver.browsingContextGetTree !== 'function') {
    throw new Error('Web input driver is missing browsingContextGetTree');
  }

  const { contexts } = await driver.browsingContextGetTree({ maxDepth: 0 });
  if (contexts.length === 0) {
    throw new Error('Web input requires a top-level browsing context');
  }

  if (contexts.length === 1) {
    const context = contexts[0]?.context;
    if (typeof context !== 'string' || context.length === 0) {
      throw new Error(
        'Web input requires a top-level browsing context with a valid context id',
      );
    }
    return context;
  }

  if (typeof driver.getWindowHandle !== 'function') {
    throw new Error(
      'Web input with several top-level contexts requires getWindowHandle',
    );
  }
  const currentHandle = await driver.getWindowHandle();
  const currentContexts = contexts.filter(
    ({ context }) => context === currentHandle,
  );
  if (currentContexts.length !== 1) {
    throw new Error(
      `Current WebDriver window ${JSON.stringify(currentHandle)} does not identify exactly one BiDi top-level context`,
    );
  }
  return currentHandle;
}
