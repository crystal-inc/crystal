import { randomUUID } from 'node:crypto';
import { expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  createTeamsOwner,
  createConfirmedE2EAccount,
  signInTeamsAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  captureTeamsCatalogFailure,
  captureTeamsAccessFailure,
  openTeamsBrowser,
  createTeamsRectangle,
  waitForCanonicalWorkspace,
  readCurrentTrash,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import {
  inviteToFile,
  acceptInvitation,
  deliveredInvitation,
  inviteToTeam,
} from '../../harness/teams/sharing.ts';

describe('Teams trash recovery', () => {
  it('personal trash retains exact 720-hour UTC expiry and stable canonical file; restoration never renews revoked file grants or canceled invitations', async () => {
    const id = randomUUID();
    const owner = await createTeamsOwner();
    const ui = teamsUi();
    const sessions: TeamsBrowser[] = [];
    const guest = {
      email: `trash-guest-${id}@crystal.test`,
      password: `Pass-${id}`,
    };
    const pending = {
      email: `trash-pending-${id}@crystal.test`,
      password: `Pass-${id}`,
    };
    try {
      await ui.navigate('/drafts');
      const filePath = await ui.createWorkspace();
      const workspaceId = filePath.split('/').at(-1)!;
      await createTeamsRectangle(`Recovery sentinel ${id}`);
      const observer = await openTeamsBrowser();
      sessions.push(observer);
      await signInTeamsAccount(owner, observer);
      const before = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > 0 && head.history.length > 0,
      );
      const guestBrowser = await openTeamsBrowser();
      sessions.push(guestBrowser);
      await createConfirmedE2EAccount(guest, guestBrowser);
      const pendingBrowser = await openTeamsBrowser();
      sessions.push(pendingBrowser);
      await createConfirmedE2EAccount(pending, pendingBrowser);
      await inviteToFile(guest.email);
      await acceptInvitation(guest.email, guestBrowser);
      await teamsUi(guestBrowser)
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guestBrowser.waitUntil(
        async () =>
          (await teamsUi(guestBrowser).text()).includes(
            `Recovery sentinel ${id}`,
          ),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Guest must actually expose the published file before direct grant removal',
        },
      );
      await inviteToFile(pending.email);
      const canceledLink = await deliveredInvitation(pending.email);
      await ui.click('Share');
      await ui.click(`Remove direct grant for ${guest.email.split('@')[0]}`);
      await ui.click('Cancel invitation');
      await ui.driver.waitUntil(
        async () => !(await ui.control('Cancel invitation').isExisting()),
        { timeout: TEAMS_TIMEOUT },
      );
      await ui.click('Close');
      await guestBrowser
        .waitUntil(
          async () =>
            (await teamsUi(guestBrowser).text()).includes('Access removed'),
          { timeout: TEAMS_TIMEOUT },
        )
        .catch(async (error) => {
          await captureTeamsAccessFailure(
            guestBrowser,
            readE2EAccount().apiOrigin,
            workspaceId,
            'trash-guest',
          );
          throw error;
        });
      await ui.navigate('/drafts');
      await ui.workspaceAction(filePath, 'Move to trash');
      await ui.screen('Move workspace to trash?');
      await ui.click('Move to trash');
      await ui.driver
        .$(`a[href="${filePath}"]`)
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      await ui.navigate('/trash');
      await ui.screen('Personal trash');
      await ui
        .control('Restore file')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const entries = await readCurrentTrash(
        observer,
        readE2EAccount().apiOrigin,
        { kind: 'personal' },
      );
      const entry = entries.find(
        (row: { resource: { id: string } }) => row.resource.id === workspaceId,
      );
      expect(entry).toBeDefined();
      expect(entry!.expiresAt - entry!.trashedAt).toBe(720 * 60 * 60 * 1000);
      expect(entry!.canRestore).toBe(true);
      expect(await ui.driver.$('time').getAttribute('datetime')).toBe(
        new Date(entry!.expiresAt).toISOString(),
      );
      await teamsUi(guestBrowser).navigate('/trash');
      expect(await teamsUi(guestBrowser).text()).not.toContain(
        'Recovery sentinel',
      );
      await ui.click('Restore file');
      await ui
        .control('Restore file')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      expect(
        (
          await readCurrentTrash(observer, readE2EAccount().apiOrigin, {
            kind: 'personal',
          })
        ).some(
          (row: { resource: { id: string } }) =>
            row.resource.id === workspaceId,
        ),
      ).toBe(false);
      await ui.navigate('/drafts');
      await ui.driver
        .$(`a[href="${filePath}"]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await ui.navigate(filePath);
      await ui.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      expect(
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      await teamsUi(guestBrowser).navigate(filePath);
      await teamsUi(guestBrowser).screen('Resource access');
      await teamsUi(pendingBrowser).openLink(canceledLink.href);
      await teamsUi(pendingBrowser).screen('Invitation');
      await expect(pendingBrowser.$('body')).toHaveText(
        expect.stringContaining('canceled'),
      );
      expect(
        await teamsUi(pendingBrowser).control('Accept invitation').isExisting(),
      ).toBe(false);
    } finally {
      await Promise.allSettled(
        sessions.map((session) => session.deleteSession()),
      );
    }
  });

  it('team recovery requires the owner; an administrator has viewing without a restore control or personal Draft disclosure', async () => {
    const id = randomUUID();
    await createTeamsOwner();
    const ui = teamsUi();
    const admin = await openTeamsBrowser();
    try {
      await ui.createTeam(`Recovery team ${id}`);
      const teamId = String(await ui.field('Workspace context').getValue());
      const projectPath = await ui.createProject(`Recovery project ${id}`);
      const filePath = await ui.createWorkspace();
      const credentials = {
        email: `recovery-admin-${id}@crystal.test`,
        password: `Pass-${id}`,
      };
      await createConfirmedE2EAccount(credentials, admin);
      const invitation = await inviteToTeam(credentials.email, teamId, 'Admin');
      await acceptInvitation(credentials.email, admin, invitation);
      await ui.navigate(`/teams/${teamId}`);
      await ui.click('Move team to trash');
      await ui.screen('Move team to trash?');
      await ui.activate(
        ui.driver.$(
          "//*[@role='dialog' and @aria-label='Move team to trash?']//button[normalize-space(.)='Move team to trash']",
        ),
      );
      await ui.screen('Team trash');
      await ui
        .control('Restore team')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await teamsUi(admin).navigate(`/teams/${teamId}/settings/trash`);
      await teamsUi(admin).screen('Team trash');
      const projection = await readCurrentTrash(
        admin,
        readE2EAccount().apiOrigin,
        { kind: 'team', teamId },
      ); // The real trash projection returns recoverable resources only; an admin has no Team recovery row.
      expect(
        projection.some(
          (row: { resource: { kind: string; id: string } }) =>
            row.resource.kind === 'team' && row.resource.id === teamId,
        ),
      ).toBe(false);
      expect(await teamsUi(admin).control('Restore team').isExisting()).toBe(
        false,
      );
      await teamsUi(admin).navigate('/drafts');
      expect(
        await teamsUi(admin).driver.$(`a[href="${filePath}"]`).isExisting(),
      ).toBe(false);
      await ui.click('Restore team');
      await ui
        .control('Restore team')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      await ui.navigate(projectPath);
      await ui.driver
        .$(`a[href="${filePath}"]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
    } finally {
      await admin.deleteSession();
    }
  });
});
