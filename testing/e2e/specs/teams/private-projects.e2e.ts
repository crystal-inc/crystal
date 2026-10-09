import { randomUUID } from 'node:crypto';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { expect } from '@wdio/globals';
import {
  createTeamsOwner,
  createConfirmedE2EAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  drawTeamsRectangle,
  createTeamsRectangle,
  waitForCanonicalWorkspace,
  captureTeamsCatalogFailure,
  openTeamsBrowser,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import {
  inviteToTeam,
  inviteToProject,
  acceptInvitation,
} from '../../harness/teams/sharing.ts';

describe('Teams private projects', () => {
  it('member cannot discover private project; admin sees it with view and receives editing only through an explicit project invitation', async () => {
    const id = randomUUID();
    await createTeamsOwner();
    const owner = teamsUi();
    const sessions: TeamsBrowser[] = [];
    try {
      await owner.createTeam(`Private team ${id}`);
      const teamId = String(await owner.field('Workspace context').getValue());
      const privateProjectPath = await owner.createProject(
        `Private parent ${id}`,
      );
      await owner.click('Project settings');
      await owner.select('Team default access', 'Invited only');
      await owner.click('Save changes');
      await owner.driver
        .$('[aria-label="Project settings"]')
        .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
      await captureTeamsCatalogFailure(
        owner.driver,
        readE2EAccount().apiOrigin,
        { kind: 'project', id: privateProjectPath.split('/').at(-1)! },
        'private-owner-after-save',
      );
      const privateFile = await owner.createWorkspace();
      const workspaceId = privateFile.split('/').at(-1)!;
      await createTeamsRectangle(`Private existing file ${id}`);
      const member = await openTeamsBrowser();
      sessions.push(member);
      const memberEmail = `private-member-${id}@crystal.test`;
      await createConfirmedE2EAccount(
        { email: memberEmail, password: `Pass-${id}` },
        member,
      );
      await acceptInvitation(
        memberEmail,
        member,
        await inviteToTeam(memberEmail, teamId),
      );
      await teamsUi(member).navigate(`/teams/${teamId}`);
      try {
        expect(await teamsUi(member).text()).not.toContain(
          `Private parent ${id}`,
        );
      } catch (error) {
        await captureTeamsCatalogFailure(
          member,
          readE2EAccount().apiOrigin,
          { kind: 'project', id: privateProjectPath.split('/').at(-1)! },
          'private-member',
        );
        await captureTeamsCatalogFailure(
          member,
          readE2EAccount().apiOrigin,
          { kind: 'team', id: teamId },
          'private-member-role',
        );
        throw error;
      }
      await teamsUi(member).navigate(privateProjectPath);
      await teamsUi(member).screen('Resource access');
      const admin = await openTeamsBrowser();
      sessions.push(admin);
      const adminEmail = `private-admin-${id}@crystal.test`;
      await createConfirmedE2EAccount(
        { email: adminEmail, password: `Pass-${id}` },
        admin,
      );
      await acceptInvitation(
        adminEmail,
        admin,
        await inviteToTeam(adminEmail, teamId, 'Admin'),
      );
      const adminUi = teamsUi(admin);
      await adminUi.navigate(privateProjectPath);
      await expect(admin.$('h1')).toHaveText(`Private parent ${id}`);
      // Child creation is management authority. Editing is proved on the owner's existing hydrated file.
      await adminUi.navigate(privateFile);
      await adminUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await admin.waitUntil(
        async () =>
          (await adminUi.text()).includes(`Private existing file ${id}`),
        { timeout: TEAMS_TIMEOUT },
      );
      const before = await waitForCanonicalWorkspace(
        owner.driver,
        readE2EAccount().apiOrigin,
        workspaceId,
      );
      await drawTeamsRectangle(admin);
      expect(
        await waitForCanonicalWorkspace(
          owner.driver,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      await adminUi.navigate(privateProjectPath);
      await adminUi.click('Share project…');
      await adminUi.screen('Share');
      expect(await adminUi.text()).toContain('administrators');
      await adminUi.click('Close');
      await owner.navigate(privateProjectPath);
      const editInvitation = await inviteToProject(adminEmail, 'Can edit');
      await acceptInvitation(adminEmail, admin, editInvitation);
      await adminUi.navigate(privateFile);
      await adminUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await drawTeamsRectangle(admin);
      await waitForCanonicalWorkspace(
        owner.driver,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > before.headSeq,
      );
    } finally {
      await Promise.allSettled(
        sessions.map((session) => session.deleteSession()),
      );
    }
  });
});
