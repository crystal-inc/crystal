import { randomUUID } from 'node:crypto';
import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  createConfirmedE2EAccount,
  createTeamsOwner,
  signInTeamsAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  openTeamsBrowser,
  readCanonicalWorkspace,
  waitForCanonicalWorkspace,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import { acceptInvitation, inviteToFile } from '../../harness/teams/sharing.ts';

// All actors exist only inside the isolated stack, browser profiles and supported native E2E bundle.
describe('Teams membership journey', () => {
  it('owner invites member; member opens shared file; guest sees only granted file; revoke closes open session; Drafts stays personal', async () => {
    const id = randomUUID();
    const owner = { email: `owner-${id}@crystal.test`, password: `Pass-${id}` };
    const member = {
      email: `member-${id}@crystal.test`,
      password: `Pass-${id}`,
    };
    const guest = { email: `guest-${id}@crystal.test`, password: `Pass-${id}` };
    const sessions: TeamsBrowser[] = [];
    let sharedWorkspacePath: string | undefined;
    let observer: TeamsBrowser | undefined;
    let beforeRevoke:
      | Awaited<ReturnType<typeof readCanonicalWorkspace>>
      | undefined;

    try {
      const ui = teamsUi();
      await createTeamsOwner(owner);
      await ui.navigate('/drafts');
      const draftPath = await ui.createWorkspace();
      await ui.navigate('/');
      await ui.createTeam(`Team ${id}`);
      const teamId = String(await ui.field('Workspace context').getValue());
      const projectPath = await ui.createProject(`Shared project ${id}`);
      const filePath = await ui.createWorkspace();
      sharedWorkspacePath = filePath;
      const memberBrowser = await openTeamsBrowser();
      sessions.push(memberBrowser);
      await createConfirmedE2EAccount(member, memberBrowser);
      const guestBrowser = await openTeamsBrowser();
      sessions.push(guestBrowser);
      await createConfirmedE2EAccount(guest, guestBrowser);
      await ui.navigate(`/teams/${teamId}/settings/invitations`);
      await ui.screen('Invite a team member');
      await ui.fill('Email', member.email);
      await ui.click('Send invitation');
      await acceptInvitation(member.email, memberBrowser);
      const memberUi = teamsUi(memberBrowser);
      await memberUi.navigate(projectPath);
      await memberBrowser
        .$(`a[href="${filePath}"]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const memberVisibleWorkspaceIds = await memberBrowser
        .$$('a[href^="/editor/"]')
        .map((link) => link.getAttribute('href'));
      expect(memberVisibleWorkspaceIds).toContain(filePath);
      await memberBrowser.$(`a[href="${filePath}"]`).click();
      await memberUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await ui.navigate(filePath);
      await inviteToFile(guest.email);
      await acceptInvitation(guest.email, guestBrowser);
      const guestUi = teamsUi(guestBrowser);
      await guestUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guestUi.navigate('/shared-with-me');
      const guestVisibleWorkspaceIds = await guestBrowser
        .$$('a[href^="/editor/"]')
        .map((link) => link.getAttribute('href'));
      expect(guestVisibleWorkspaceIds).toContain(filePath);
      expect(guestVisibleWorkspaceIds).not.toContain(draftPath);
      expect(await guestUi.text()).not.toContain(`Team ${id}`);
      expect(await guestUi.text()).not.toContain(`Shared project ${id}`);
      await guestUi.navigate(draftPath);
      await expect(guestBrowser.$('body')).toHaveText(
        expect.stringContaining('access'),
      );
      await guestUi.navigate(filePath);
      await guestUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      observer = await openTeamsBrowser();
      sessions.push(observer);
      await signInTeamsAccount(owner, observer);
      await ui.click('Share');
      await ui.screen('Share');
      await browser.saveScreenshot(`/tmp/task19-positive-share-${id}.png`);
      beforeRevoke = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        filePath.split('/').at(-1)!,
      );
      await ui.click(`Remove direct grant for ${guest.email.split('@')[0]}`);
      await guestBrowser.waitUntil(
        async () => (await guestUi.text()).includes('Access removed'),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: 'Revoke must close the already open guest editor',
        },
      );
      const revokedFileScreen = (await guestUi.text()).includes(
        'Access removed',
      )
        ? 'Access removed'
        : 'editor';
      expect(revokedFileScreen).toBe('Access removed');
      await guestBrowser.saveScreenshot(
        `/tmp/task19-guest-access-removed-${id}.png`,
      );
      expect(
        await readCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          filePath.split('/').at(-1)!,
        ),
      ).toEqual(beforeRevoke);
      await memberUi.navigate(draftPath);
      await expect(memberBrowser.$('body')).toHaveText(
        expect.stringContaining('access'),
      );
    } catch (error) {
      const guestBrowser = sessions[1];
      if (guestBrowser && sharedWorkspacePath) {
        await guestBrowser.saveScreenshot(`/tmp/task19-guest-revoke-${id}.png`);
        const source = await guestBrowser.getPageSource();
        await import('node:fs/promises').then((fs) =>
          fs.writeFile(`/tmp/task19-guest-revoke-${id}.html`, source),
        );
        const workspaceId = sharedWorkspacePath.split('/').at(-1)!;
        const current = await guestBrowser.execute(
          async (origin: string, workspaceId: string) => {
            const session = await (
              await fetch(`${origin}/auth/session`, {
                credentials: 'include',
                signal: AbortSignal.timeout(15000),
              })
            ).json();
            const response = await fetch(`${origin}/rpc/sharing/inspect`, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'x-crystal-csrf': session.csrfToken,
              },
              body: JSON.stringify({
                json: { resource: { kind: 'workspace', id: workspaceId } },
              }),
              signal: AbortSignal.timeout(15000),
            });
            const inspection = await response.json();
            return {
              path: location.pathname,
              visibility: document.visibilityState,
              focused: document.hasFocus(),
              body: document.body.innerText.slice(0, 1800),
              currentInspectionStatus: response.status,
              currentCapabilities: inspection.json?.access?.capabilities,
              resources: performance
                .getEntriesByType('resource')
                .filter((entry) =>
                  new URL(entry.name).pathname.includes('/rpc/'),
                )
                .map((entry) => ({
                  path: new URL(entry.name).pathname,
                  duration: Math.round(entry.duration),
                })),
            };
          },
          readE2EAccount().apiOrigin,
          workspaceId,
        );
        const after = observer
          ? await readCanonicalWorkspace(
              observer,
              readE2EAccount().apiOrigin,
              workspaceId,
            ).catch((observerError) => ({
              observerError: String(observerError),
            }))
          : undefined;
        throw new Error(
          `Actual guest after revoke: ${JSON.stringify({ current, beforeRevoke, after })}`,
          { cause: error },
        );
      }
      throw error;
    } finally {
      await Promise.allSettled(
        sessions.map((session) => session.deleteSession()),
      );
    }
  });
});
