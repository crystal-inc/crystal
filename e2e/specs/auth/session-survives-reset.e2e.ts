import { refreshSessionThroughProduct } from '../../harness/core/lifecycle/productAuth.ts';
import { createHarness } from '../../harness/index.ts';

describe('auth session', () => {
  it('survives the cheap scenario reset', async () => {
    const harness = createHarness();
    await harness.app.prepareScenario('empty');
    await harness.app.prepareScenario('empty'); // the cheap path, after a cold boot
    // The worker signed the application in once, before any spec ran; every later spec relies on
    // the reset leaving that session where the product keeps it — the cookie jar on web, the
    // Keychain behind the packaged app. The product proves it by refreshing: the refresh spends
    // what it kept, and the server answers with a session only if it still honours it.
    await refreshSessionThroughProduct(harness.target);
  });
});
