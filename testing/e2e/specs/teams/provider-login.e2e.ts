import { expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  createTeamsOwner,
  signInTeamsAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  openTeamsBrowser,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import {
  inviteToFile,
  deliveredInvitation,
} from '../../harness/teams/sharing.ts';

async function currentPrincipal(driver: TeamsBrowser) {
  return driver.execute(async (origin: string) => {
    const response = await fetch(`${origin}/auth/session`, {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(`Current real session HTTP ${response.status}`);
    const session = await response.json();
    const bytes = new TextEncoder().encode(session.principal.sessionId);
    const sid = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      (value) => value.toString(16).padStart(2, '0'),
    ).join('');
    return { userId: session.principal.userId, sid };
  }, readE2EAccount().apiOrigin);
}
async function signOut(driver: TeamsBrowser) {
  const ui = teamsUi(driver);
  await ui.click('Account menu');
  await ui.activate(
    driver.$('//*[@role="menuitem"][normalize-space(.)="Sign out"]'),
  );
  await ui.screen('Welcome to Crystal');
}
async function providerLogin(driver: TeamsBrowser) {
  const ui = teamsUi(driver);
  await ui.screen('Welcome to Crystal');
  const opener = await driver.getWindowHandle();
  const before = await driver.getWindowHandles();
  await ui.click('Continue with local');
  let popup: string | undefined;
  await driver.waitUntil(
    async () => {
      popup = (await driver.getWindowHandles()).find(
        (handle) => !before.includes(handle),
      );
      return !!popup;
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: 'Real local provider must open a browser window',
    },
  );
  try {
    await driver.switchToWindow(popup!);
    await teamsUi(driver).screen('Local identity consent');
    const openerPresent = await driver.execute(() => window.opener !== null);
    console.log(
      `[Teams local provider] ${JSON.stringify({ mode: process.env.CRYSTAL_E2E_LOCAL_OIDC_COOP ?? 'same-origin-allow-popups', openerPresent })}`,
    );
    await teamsUi(driver).click('Continue to Crystal');
  } finally {
    await driver.switchToWindow(opener);
  }
}

describe('Teams local provider browser return', () => {
  it('real provider consent preserves the exact shared-file target and invitation target under the configured immutable COOP mode', async () => {
    await createTeamsOwner();
    const owner = teamsUi();
    await owner.navigate('/drafts');
    const filePath = await owner.createWorkspace();
    await owner.click('Share');
    await owner.select(
      'Who can open this link',
      'Anyone with the link, signed in',
    );
    await owner.select('Link permission', 'Can view');
    await owner.click('Save link access');
    await owner
      .field('Current sharing link')
      .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
    const shared = String(await owner.field('Current sharing link').getValue());
    await owner.click('Close');
    const actor = await openTeamsBrowser();
    try {
      // Setup identity is the one per-run SMTP-confirmed address bound by the Node fixture.
      // Its visible password session identifies it; this is not main-actor registration proof.
      await signInTeamsAccount(readE2EAccount(), actor);
      const setup = await currentPrincipal(actor);
      await signOut(actor);
      await teamsUi(actor).openLink(shared);
      await providerLogin(actor);
      await teamsUi(actor)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const returned = new URL(await actor.getUrl());
      expect(returned.pathname).toBe(new URL(shared).pathname);
      expect(returned.searchParams.get('linkId')).toBe(
        new URL(shared).searchParams.get('linkId'),
      );
      const first = await currentPrincipal(actor);
      expect(first.userId).toBe(setup.userId);
      expect(first.sid).not.toBe(setup.sid);
      await inviteToFile(readE2EAccount().email);
      const invitation = await deliveredInvitation(readE2EAccount().email);
      await signOut(actor);
      await teamsUi(actor).openLink(invitation.href);
      await providerLogin(actor);
      await teamsUi(actor).screen('Invitation');
      expect(new URL(await actor.getUrl()).pathname).toBe(invitation.pathname);
      expect(await teamsUi(actor).text()).toContain(readE2EAccount().email);
      const second = await currentPrincipal(actor);
      expect(second.userId).toBe(setup.userId);
      expect(second.sid).not.toBe(first.sid);
      await teamsUi(actor).click('Accept invitation');
      await teamsUi(actor)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      expect(new URL(await actor.getUrl()).pathname).toBe(filePath);
    } catch (error) {
      const state = await actor.execute(async (origin: string) => {
        const response = await fetch(`${origin}/auth/session`, {
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
        });
        const value = await response.json();
        return {
          path: location.pathname,
          queryKeys: [...new URL(location.href).searchParams.keys()],
          body: document.body.innerText.slice(0, 1800),
          sessionStatus: response.status,
          userId: value.principal?.userId,
        };
      }, readE2EAccount().apiOrigin);
      const path = `/tmp/task19-provider-${process.env.CRYSTAL_E2E_LOCAL_OIDC_COOP ?? 'same-origin-allow-popups'}-${Date.now()}`;
      await actor.saveScreenshot(`${path}.png`);
      const { writeFile } = await import('node:fs/promises');
      await writeFile(`${path}.html`, await actor.getPageSource());
      throw new Error(
        `Actual provider opener after consent: ${JSON.stringify({ state, artifact: path })}`,
        { cause: error },
      );
    } finally {
      await actor.deleteSession();
    }
  });
});
