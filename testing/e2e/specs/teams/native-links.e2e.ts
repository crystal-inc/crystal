import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import { randomUUID } from 'node:crypto';
import { browser, expect } from '@wdio/globals';
import { createHarness } from '../../harness/index.ts';
import { createMacOsShell } from '../../harness/native/macosShell.ts';
import {
  createConfirmedE2EAccount,
  finishNativeTeamsOnboarding,
  nativeTeamsClick,
  nativeTeamsVisible,
  signInNativeTeams,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  openTeamsBrowser,
  TEAMS_TIMEOUT,
} from '../../harness/teams/catalog.ts';
import { resolveWebE2EServer } from '../../config/webServer.ts';

describe('Teams native portable links', () => {
  it('native visible account login and Editor Share copy a public app URL that opens in the same authenticated account browser', async () => {
    const harness = createHarness();
    const shell = createMacOsShell(harness.target, harness.automationProfile);
    const clipboard = await shell.readClipboard();
    const web = await openTeamsBrowser();
    try {
      const id = randomUUID();
      const credentials = {
        email: `native-link-${id}@crystal.test`,
        password: `Pass-${id}`,
      };
      await createConfirmedE2EAccount(credentials, web);
      await finishNativeTeamsOnboarding();
      await nativeTeamsClick('Account menu');
      await nativeTeamsClick('Sign out');
      await browser.waitUntil(() => nativeTeamsVisible('Welcome to Crystal'), {
        timeout: TEAMS_TIMEOUT,
      });
      await signInNativeTeams(credentials);
      await nativeTeamsClick('New workspace');
      await nativeTeamsClick('Share');
      await nativeTeamsClick('Save link access');
      await browser.waitUntil(
        () => nativeTeamsVisible('Current sharing link'),
        { timeout: TEAMS_TIMEOUT },
      );
      requireNativeRuntimeCommand(browser, 'crystalReadAccessibleControlValue');
      const expected = (
        await browser.crystalReadAccessibleControlValue('Current sharing link')
      ).value;
      expect(new URL(expected).origin).toBe(resolveWebE2EServer().baseUrl);
      await nativeTeamsClick('Copy link');
      await browser.waitUntil(
        async () => (await shell.readClipboard()) === expected,
        { timeout: TEAMS_TIMEOUT },
      );
      const copied = await shell.readClipboard();
      expect(copied).toBe(expected);
      await teamsUi(web).openLink(copied);
      await teamsUi(web)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      expect(new URL(await web.getUrl()).pathname).toBe(
        new URL(copied).pathname,
      );
    } finally {
      await web.deleteSession();
      await shell.writeClipboard(clipboard);
    }
  });
});
