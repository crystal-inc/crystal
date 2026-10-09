import { randomUUID } from 'node:crypto';
import { browser, expect } from '@wdio/globals';
import { resolveWebE2EServer } from '../../config/webServer.ts';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  createTeamsOwner,
  createConfirmedE2EAccount,
  signInTeamsAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  captureTeamsAccessFailure,
  openTeamsBrowser,
  createTeamsRectangle,
  waitForCanonicalWorkspace,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import {
  inviteToTeam,
  inviteToFile,
  acceptInvitation,
} from '../../harness/teams/sharing.ts';

describe('Teams transfer and revoke', () => {
  it('transfer keeps actual file ID, canonical content and history; old project membership closes while an independent file grant survives', async () => {
    const id = randomUUID();
    const owner = await createTeamsOwner();
    const ui = teamsUi();
    const sessions: TeamsBrowser[] = [];
    const member = {
      email: `transfer-member-${id}@crystal.test`,
      password: `Pass-${id}`,
    };
    const guest = {
      email: `transfer-guest-${id}@crystal.test`,
      password: `Pass-${id}`,
    };
    try {
      await ui.createTeam(`Source team ${id}`);
      const teamId = String(await ui.field('Workspace context').getValue());
      const sourcePath = await ui.createProject(`Source project ${id}`);
      const filePath = await ui.createWorkspace();
      const workspaceId = filePath.split('/').at(-1)!;
      await createTeamsRectangle(`Transfer sentinel ${id}`);
      const observer = await openTeamsBrowser();
      sessions.push(observer);
      await signInTeamsAccount(owner, observer);
      const before = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > 0 && head.history.length > 0,
      );
      expect(before.byteLength).toBeGreaterThan(0);
      const memberBrowser = await openTeamsBrowser();
      sessions.push(memberBrowser);
      await createConfirmedE2EAccount(member, memberBrowser);
      const guestBrowser = await openTeamsBrowser();
      sessions.push(guestBrowser);
      await createConfirmedE2EAccount(guest, guestBrowser);
      const memberInvite = await inviteToTeam(member.email, teamId);
      await acceptInvitation(member.email, memberBrowser, memberInvite);
      await teamsUi(memberBrowser).openLink(
        `${resolveWebE2EServer().baseUrl}${filePath}`,
      );
      await teamsUi(memberBrowser)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await memberBrowser.waitUntil(
        async () =>
          (await teamsUi(memberBrowser).text()).includes(
            `Transfer sentinel ${id}`,
          ),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Member must actually expose the published editor content before transfer',
        },
      );
      await ui.navigate(filePath);
      await inviteToFile(guest.email);
      await acceptInvitation(guest.email, guestBrowser);
      await teamsUi(guestBrowser)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guestBrowser.waitUntil(
        async () =>
          (await teamsUi(guestBrowser).text()).includes(
            `Transfer sentinel ${id}`,
          ),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Direct guest must expose the same published content before transfer',
        },
      );
      await ui.navigate('/');
      await ui.createTeam(`Target team ${id}`);
      const targetProjectName = `Target project ${id}`;
      const destinationPath = await ui.createProject(targetProjectName);
      await ui.navigate(sourcePath);
      await ui.workspaceAction(filePath, 'Move…');
      await ui.screen('Transfer resource');
      for (let tab = 0; tab < 8; tab++) {
        await ui.press('Tab');
        expect(
          await browser.execute(() =>
            document.activeElement
              ?.closest('[role="dialog"]')
              ?.getAttribute('aria-label'),
          ),
        ).toBe('Transfer resource');
      }
      await ui.press('Escape');
      await browser
        .$('[aria-label="Transfer resource"]')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      expect(
        await browser.execute(() =>
          document.activeElement?.getAttribute('aria-label'),
        ),
      ).toBe('Actions for Untitled');
      await ui.workspaceAction(filePath, 'Move…');
      await ui.screen('Transfer resource');
      await ui.driver.waitUntil(
        async () =>
          (await ui.field('Destination').$('option').isExisting()) &&
          (await ui.field('Destination').getText()).includes(targetProjectName),
        { timeout: TEAMS_TIMEOUT },
      );
      await ui.select(
        'Destination',
        `Target team ${id} / ${targetProjectName}`,
      );
      await ui.click('Preview transfer');
      await ui.screen('Transfer access changes');
      expect(await ui.text()).toContain('will be removed.');
      await ui.click('Confirm transfer');
      await ui.driver
        .$('[aria-label="Transfer resource"]')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      await ui.navigate(destinationPath);
      await ui.driver
        .$(`a[href="${filePath}"]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      expect(
        await ui.driver
          .$$('a[href^="/editor/"]')
          .map((link) => link.getAttribute('href')),
      ).toContain(filePath);
      await memberBrowser
        .waitUntil(
          async () =>
            (await teamsUi(memberBrowser).text()).includes('Access removed'),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Moving out of the member project must revoke the already-open old membership session',
          },
        )
        .catch(async (error) => {
          await captureTeamsAccessFailure(
            memberBrowser,
            readE2EAccount().apiOrigin,
            workspaceId,
            'transfer-member',
          );
          throw error;
        });
      await teamsUi(guestBrowser)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const after = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
      );
      expect(after).toEqual(before);
      await teamsUi(guestBrowser).openLink(
        `${resolveWebE2EServer().baseUrl}${filePath}`,
      );
      await teamsUi(guestBrowser)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await ui.navigate(filePath);
      await ui.click('Share');
      await ui.click(`Remove direct grant for ${guest.email.split('@')[0]}`);
      await guestBrowser.waitUntil(
        async () =>
          (await teamsUi(guestBrowser).text()).includes('Access removed'),
        { timeout: TEAMS_TIMEOUT },
      );
      expect(
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
    } finally {
      await Promise.allSettled(
        sessions.map((session) => session.deleteSession()),
      );
    }
  });
});
