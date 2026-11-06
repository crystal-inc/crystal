import { createHarness } from '../../harness/index.ts';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  switchE2EAccount,
  signInTeamsAccount,
} from '../../harness/teams/accounts.ts';
import {
  createTeamsRectangle,
  installTeamsAuthorityPlugin,
  runTeamsAuthorityPlugin,
  waitForCanonicalWorkspace,
  readCanonicalWorkspace,
} from '../../harness/teams/catalog.ts';
import { randomUUID } from 'node:crypto';
import { expect } from '@wdio/globals';
import {
  createTeamsOwner,
  createConfirmedE2EAccount,
} from '../../harness/teams/accounts.ts';
import {
  teamsUi,
  openTeamsBrowser,
  TEAMS_TIMEOUT,
} from '../../harness/teams/catalog.ts';

async function waitForShareTriggerFocus(
  ui: ReturnType<typeof teamsUi>,
  name: string,
  message: string,
) {
  type FocusObservation = {
    focused: boolean;
    candidates: number;
    triggerDisabled: boolean | null;
    active: {
      tagName: string | null;
      role: string | null;
      label: string | null;
      buttonText: string | null;
    };
  };
  let first: FocusObservation | undefined;
  let last: FocusObservation | undefined;
  try {
    await ui.driver.waitUntil(
      async () => {
        last = await ui.driver.execute((name: string) => {
          const buttons = Array.from(
            document.querySelectorAll('button'),
          ).filter(
            (button) =>
              (button.getAttribute('aria-label') === name ||
                (!button.hasAttribute('aria-label') &&
                  button.textContent?.trim() === name)) &&
              button.getClientRects().length > 0,
          );
          const active = document.activeElement;
          return {
            focused: buttons.length === 1 && active === buttons[0],
            candidates: buttons.length,
            triggerDisabled: buttons[0]?.disabled ?? null,
            active: {
              tagName: active?.tagName ?? null,
              role: active?.getAttribute('role') ?? null,
              label: active?.getAttribute('aria-label') ?? null,
              // Never capture body text or form values in failure artifacts.
              buttonText:
                active instanceof HTMLButtonElement
                  ? (active.textContent?.trim().slice(0, 128) ?? null)
                  : null,
            },
          };
        }, name);
        first ??= last;
        return last.focused;
      },
      { timeout: TEAMS_TIMEOUT, timeoutMsg: message },
    );
  } catch (cause) {
    throw new Error(`${message}; focus=${JSON.stringify({ first, last })}`, {
      cause,
    });
  }
}

describe('Teams guest access', () => {
  it('editor Share opens; nested invitation contains Tab focus; Escape closes only invitation and restores Share focus', async () => {
    await createTeamsOwner();
    const ui = teamsUi();
    await ui.navigate('/drafts');
    await ui.createWorkspace();
    await ui.click('Share');
    await ui.screen('Share');
    await ui.click('Invite by email');
    await ui.screen('Invite to resource');
    for (let tab = 0; tab < 8; tab++) {
      await ui.press('Tab');
      const owner = await ui.driver.execute(() =>
        document.activeElement
          ?.closest('[role="dialog"]')
          ?.getAttribute('aria-label'),
      );
      expect(owner).toBe('Invite to resource');
    }
    await ui.press('Escape');
    await ui.driver
      .$('[aria-label="Invite to resource"]')
      .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
    await ui.screen('Share');
    await waitForShareTriggerFocus(
      ui,
      'Invite by email',
      'Nested invitation Escape must restore its actual Share trigger focus',
    );
    await ui.press('Escape');
    await ui.driver
      .$('[aria-label="Share"][role="dialog"]')
      .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
    await waitForShareTriggerFocus(
      ui,
      'Share',
      'Outer Share Escape must restore its actual editor Share trigger focus',
    );
  });

  it('link-only project edit creates and imports stable actual children; duplicate targets personal Drafts; view-only cannot create or import or discover team membership', async () => {
    const id = randomUUID();
    await createTeamsOwner();
    const owner = teamsUi();
    await owner.createTeam(`Link team ${id}`);
    const projectPath = await owner.createProject(`Link parent ${id}`);
    await owner.click('Project options');
    await owner.click('Project settings');
    await owner.select('Team default access', 'Invited only');
    await owner.click('Save changes');
    await owner.driver
      .$('[aria-label="Project settings"]')
      .waitForDisplayed({ reverse: true, timeout: TEAMS_TIMEOUT });
    await owner.click('Share project');
    await owner.select(
      'Who can open this link',
      'Anyone with the link, signed in',
    );
    await owner.select('Link permission', 'Can edit');
    await owner.click('Save link access');
    await owner
      .field('Current sharing link')
      .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
    const editLink = String(
      await owner.field('Current sharing link').getValue(),
    );
    await owner.click('Close');
    const guest = await openTeamsBrowser();
    const viewer = await openTeamsBrowser();
    try {
      await createConfirmedE2EAccount(
        { email: `link-guest-${id}@crystal.test`, password: `Pass-${id}` },
        guest,
      );
      const guestUi = teamsUi(guest);
      await guestUi.openLink(editLink);
      await expect(guestUi.control('New file')).toBeEnabled();
      const childPath = await guestUi.createWorkspace();
      expect(new URL(editLink).searchParams.get('linkId')).toBeTruthy();
      expect(new URL(await guest.getUrl()).searchParams.get('linkId')).toBe(
        new URL(editLink).searchParams.get('linkId'),
      );
      await guestUi.openLink(editLink);
      const importedPath = await guestUi.importWorkspace();
      expect(importedPath).not.toBe(childPath);
      expect(new URL(await guest.getUrl()).searchParams.get('linkId')).toBe(
        new URL(editLink).searchParams.get('linkId'),
      );
      await guestUi.openLink(editLink);
      await guestUi.workspaceAction(importedPath, 'Duplicate to Drafts');
      await guest.waitUntil(
        async () =>
          new URL(await guest.getUrl()).pathname.startsWith('/editor/'),
        { timeout: TEAMS_TIMEOUT },
      );
      const duplicatePath = new URL(await guest.getUrl()).pathname;
      expect(duplicatePath).not.toBe(importedPath);
      expect(duplicatePath).not.toBe(childPath);
      await guestUi
        .control('Share')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guestUi.navigate('/drafts');
      await guest
        .$(`a[href="${duplicatePath}"]`)
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      expect(
        await guest
          .$$('a[href^="/editor/"]')
          .map((link) => link.getAttribute('href')),
      ).toEqual([duplicatePath]);
      await owner.navigate(projectPath);
      const children = await owner.driver
        .$$('a[href^="/editor/"]')
        .map((link) => link.getAttribute('href'));
      expect(children.toSorted()).toEqual([childPath, importedPath].toSorted());
      await owner.click('Share project');
      await owner.select('Link permission', 'Can view');
      await owner.click('Save link access');
      await owner.driver.waitUntil(
        async () =>
          String(await owner.field('Current sharing link').getValue()) !==
          editLink,
        { timeout: TEAMS_TIMEOUT },
      );
      const viewLink = String(
        await owner.field('Current sharing link').getValue(),
      );
      await owner.click('Close');
      await createConfirmedE2EAccount(
        { email: `link-viewer-${id}@crystal.test`, password: `Pass-${id}` },
        viewer,
      );
      const viewerUi = teamsUi(viewer);
      await viewerUi.openLink(viewLink);
      await expect(viewerUi.control('New file')).toBeDisabled();
      expect(await viewerUi.control('Import .crystal').isExisting()).toBe(
        false,
      );
      await viewerUi.navigate('/');
      expect(await viewerUi.text()).not.toContain(`Link team ${id}`);
      await owner.navigate(projectPath);
      expect(
        (
          await owner.driver
            .$$('a[href^="/editor/"]')
            .map((link) => link.getAttribute('href'))
        ).toSorted(),
      ).toEqual([childPath, importedPath].toSorted());
    } finally {
      await Promise.allSettled([guest.deleteSession(), viewer.deleteSession()]);
    }
  });
});

describe('Teams read-only authority through public editor actions', () => {
  it('read-only physical gesture, Undo and agent controls retain canonical bytes/history; registered web plugin execution also respects view authority', async () => {
    const id = randomUUID();
    const owner = await createTeamsOwner();
    const ui = teamsUi();
    const h = createHarness();
    await ui.navigate('/drafts');
    const filePath = await ui.createWorkspace();
    const workspaceId = filePath.split('/').at(-1)!;
    await createTeamsRectangle(`Readonly sentinel ${id}`);
    const observer = await openTeamsBrowser();
    const viewer = await openTeamsBrowser();
    try {
      await signInTeamsAccount(owner, observer);
      const gestureHead = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
        (head) => head.headSeq > 0 && head.history.length > 0,
      );
      if (h.automationProfile.id === 'web-chromium') {
        await installTeamsAuthorityPlugin();
        await runTeamsAuthorityPlugin();
        await waitForCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > gestureHead.headSeq,
        );
        await ui.click('Plugins');
        await ui.driver.waitUntil(
          async () => (await ui.text()).includes('Golden frame'),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'The real installed plugin must first prove an editable execution',
          },
        );
      }
      const before = await waitForCanonicalWorkspace(
        observer,
        readE2EAccount().apiOrigin,
        workspaceId,
      );
      await ui.click('Share');
      await ui.select(
        'Who can open this link',
        'Anyone with the link, signed in',
      );
      await ui.select('Link permission', 'Can view');
      await ui.click('Save link access');
      const viewLink = String(
        await ui.field('Current sharing link').getValue(),
      );
      await ui.click('Close');
      const credentials = {
        email: `readonly-${id}@crystal.test`,
        password: `Pass-${id}`,
      };
      const confirmedViewer = await createConfirmedE2EAccount(
        credentials,
        viewer,
      );
      await switchE2EAccount(confirmedViewer);
      await ui.openLink(viewLink);
      await ui.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await ui.driver.waitUntil(
        async () => (await ui.text()).includes(`Readonly sentinel ${id}`),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Viewer must visibly hydrate the real server content before denied gestures',
        },
      );
      await h.input.keyboard.press('r');
      const canvas = await ui.driver.$('canvas');
      const bounds = await canvas.getSize();
      const position = await canvas.getLocation();
      await h.input.dragBounds({
        bounds: { ...position, ...bounds },
        from: { x: 0.45, y: 0.65 },
        to: { x: 0.65, y: 0.8 },
      });
      expect(
        await readCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      await h.input.keyboard.press('Meta+z');
      expect(
        await readCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
      if (h.automationProfile.id === 'web-chromium') {
        await ui.click('Plugins');
        await ui.click('Run Golden universal plugin');
        await ui.driver.waitUntil(
          async () =>
            (await ui.text()).includes(
              'Plugin runtime crashed inside the sandbox.',
            ),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Real plugin edit attempt must be rejected by current read authority',
          },
        );
        expect(
          await readCanonicalWorkspace(
            observer,
            readE2EAccount().apiOrigin,
            workspaceId,
          ),
        ).toEqual(before);
        await ui.click('Plugins');
      }
      if (await ui.control('New chat').isEnabled()) {
        await ui.click('New chat');
        await ui.screen('AI conversation');
        const composer = ui.driver.$('textarea[aria-label="Ask AI"]');
        if (await composer.isEnabled()) {
          await ui.fill('Ask AI', 'Add a card');
          const send = ui.control('Send');
          if (await send.isEnabled()) {
            await ui.click('Send');
            await ui.driver.waitUntil(
              async () => {
                const text = (
                  await ui.driver
                    .$('section[aria-label="AI conversation"]')
                    .getText()
                ).toLowerCase();
                return text.includes(
                  'you need edit access to ask the agent to work on this workspace.',
                );
              },
              { timeout: TEAMS_TIMEOUT },
            );
          } else await expect(send).toBeDisabled();
        } else await expect(composer).toBeDisabled();
      } else await expect(ui.control('New chat')).toBeDisabled();
      expect(
        await readCanonicalWorkspace(
          observer,
          readE2EAccount().apiOrigin,
          workspaceId,
        ),
      ).toEqual(before);
    } finally {
      await Promise.allSettled([
        observer.deleteSession(),
        viewer.deleteSession(),
      ]);
    }
  });
});
