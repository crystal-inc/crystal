import { browser, expect } from '@wdio/globals';

import { readE2EAccount } from '../../config/e2eAccount.ts';
import { createHarness } from '../../harness/index.ts';

describe('auth session', () => {
  it('survives the cheap scenario reset', async () => {
    const harness = createHarness();
    await harness.app.prepareScenario('empty');
    await harness.app.prepareScenario('empty'); // the cheap path, after a cold boot
    // The worker signed the page in once, before any spec ran; every later spec relies on
    // the reset leaving that session in the browser's cookie jar.
    const status = await browser.execute(async (apiOrigin: string) => {
      const response = await fetch(`${apiOrigin}/auth/session`, {
        credentials: 'include',
      });
      return response.status;
    }, readE2EAccount().apiOrigin);
    expect(status).toBe(200);
  });
});
