import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { currentWebTopLevelContext } from '../../harness/core/input/transport/webContext.ts';
import {
  TEAMS_TIMEOUT,
  readCanonicalWorkspace,
  readPendingWorkspaceOperations,
  waitForCanonicalWorkspace,
  xpathLiteral,
  type TeamsBrowser,
} from '../../harness/teams/catalog.ts';
import {
  canvasBounds,
  canvasScale,
  MAGENTA,
  waitForPaint,
  withLiveCollaboration,
  type LiveCollaborationPair,
} from '../../harness/teams/liveCollaboration.ts';
import {
  applyTokenFromMenu,
  authorToken,
  closeTokensPanel,
  openTokenForm,
  openTokensPanel,
  readTokenChipLines,
  saveTokenForm,
  waitForPropertyValue,
  waitForTokenBinding,
} from '../editor/tokens/_tokensTestKit.ts';

const TOKEN_PATH = 'collaboration.width';
const INITIAL_WIDTH = 100;

function pageTab(driver: TeamsBrowser, name: string) {
  return driver.$(
    `//*[@aria-label='Pages']//button[@role='tab'][@title=${xpathLiteral(name)}]`,
  );
}

async function activePageName(driver: TeamsBrowser): Promise<string> {
  return driver.execute(() => {
    const tab = document.querySelector(
      '[aria-label="Pages"] [role="tab"][aria-selected="true"]',
    );
    const name = tab?.getAttribute('title');
    if (!name) throw new Error('Editor must expose its active page tab');
    return name;
  });
}

async function waitForActivePage(driver: TeamsBrowser, name: string) {
  await driver.waitUntil(
    async () =>
      (await pageTab(driver, name).getAttribute('aria-selected')) === 'true',
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: `Actual editor must stay on page ${name}`,
    },
  );
}

async function focusAuthor() {
  await browser.browsingContextActivate({
    context: await currentWebTopLevelContext(browser),
  });
  await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
    timeout: TEAMS_TIMEOUT,
    timeoutMsg: 'Author must own physical keyboard input for the token draft',
  });
}

async function publicationIdle(workspaceId: string) {
  await browser.waitUntil(
    async () =>
      (await readPendingWorkspaceOperations(browser, workspaceId)).length === 0,
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'UI-created page, token, shape and binding must receive their publication receipts',
    },
  );
}

async function createDependentRectangle({ h, ui }: LiveCollaborationPair) {
  await closeTokensPanel(h);
  await focusAuthor();
  await h.editor.selectTool('rectangle');
  const canvas = await canvasBounds(browser);
  const point = {
    x: Math.round(canvas.x + canvas.width * 0.5),
    y: Math.round(canvas.y + canvas.height * 0.25),
  };
  await browser.waitUntil(
    () =>
      browser.execute(
        (at: { x: number; y: number }) =>
          document.elementFromPoint(at.x, at.y)?.tagName === 'CANVAS',
        point,
      ),
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'New page rectangle must be created on the physically exposed canvas',
    },
  );
  await h.input.clickBounds({ ...point, width: 2, height: 2 });
  const rectangle = browser.$(
    "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
  );
  await rectangle.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
  await ui.activate(rectangle);
  await waitForPropertyValue(h, 'Width', String(INITIAL_WIDTH));
  await waitForPropertyValue(h, 'Height', '100');
  await (await h.editor.property('Fill 1 color')).click();
  await (await h.editor.property('Hex color')).setValue('#FF00FF');
  await (await h.editor.property('Hex color')).waitForValue('#FF00FF');
  // No token edit is open here: Escape dismisses only the colour picker.
  await h.input.keyboard.press('Escape');
  await waitForPaint(browser, MAGENTA, null, 'token-dependent-author-created');
  await ui.activate(rectangle);
  await openTokensPanel(h);
  await applyTokenFromMenu(h, TOKEN_PATH, ['Width']);
  await waitForTokenBinding(h, 'Width', TOKEN_PATH);
  await waitForPropertyValue(h, 'Width', String(INITIAL_WIDTH));
  await closeTokensPanel(h);
}

describe('Live global token collaboration across pages', () => {
  it('COLLAB-004 — off-page sizing drafts paint an independent peer before one commit-on-close; one Undo and invalid-name abandonment clear the preview', async () => {
    await withLiveCollaboration(async (pair) => {
      const { h, peer, guest, workspaceId, linkId } = pair;
      const apiOrigin = readE2EAccount().apiOrigin;
      const canonical = () =>
        readCanonicalWorkspace(guest, apiOrigin, workspaceId, linkId);
      const authorPage = await activePageName(browser);
      await focusAuthor();
      await h.input.clickControl(
        await browser
          .$('[aria-label="Pages"] button[aria-label="Add page"]')
          .getElement(),
      );
      await browser.waitUntil(
        async () => (await activePageName(browser)) !== authorPage,
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Ordinary Add page must create and activate a distinct second page',
        },
      );
      const dependentPage = await activePageName(browser);
      expect(dependentPage).not.toBe(authorPage);
      await browser.waitUntil(
        () =>
          browser.execute(
            () =>
              document.querySelectorAll(
                '[role="treeitem"][aria-selected="true"]',
              ).length === 0,
          ),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg: 'New page must have no selected layer',
        },
      );
      await openTokensPanel(h);
      // The fresh workspace has no token sets. The public create form creates
      // its documented Global set; nothing is seeded through a scenario bridge.
      await authorToken(h, {
        type: 'sizing',
        path: TOKEN_PATH,
        value: String(INITIAL_WIDTH),
      });
      await createDependentRectangle(pair);
      await publicationIdle(workspaceId);

      await pageTab(guest, dependentPage).waitForDisplayed({
        timeout: TEAMS_TIMEOUT,
      });
      await peer.activate(pageTab(guest, dependentPage));
      await waitForActivePage(guest, dependentPage);
      const peerRectangle = guest.$(
        "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
      );
      await peerRectangle.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await peer.activate(peerRectangle);
      await guest.waitUntil(
        async () =>
          String(await peer.field('Width').getValue()) ===
          String(INITIAL_WIDTH),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Independent peer must read the bound dependent width on the second page',
        },
      );
      const start = await waitForPaint(
        guest,
        MAGENTA,
        null,
        'token-dependent-peer-baseline',
      );
      const peerScale = await canvasScale(guest);
      await focusAuthor();
      await h.editor.selectPage(authorPage);
      await waitForActivePage(browser, authorPage);
      await openTokensPanel(h);
      const baseline = await canonical();
      const form = await openTokenForm(h, TOKEN_PATH);
      const value = await form.property('Value');
      const poses = [140, 180] as const;
      for (const width of poses) {
        // Enter would close and commit this edit. typeValue leaves the real
        // form open with its keystroke-authored draft still held.
        await value.typeValue(String(width));
        await value.waitForValue(String(width));
        await form.waitForOpen();
        await waitForActivePage(browser, authorPage);
        await waitForActivePage(guest, dependentPage);
        await waitForPaint(
          guest,
          MAGENTA,
          {
            ...start,
            width: start.width + (width - INITIAL_WIDTH) * peerScale,
          },
          `token-off-page-held-${width}`,
        );
        // Includes exact snapshot digest/byte length, head/state hash and every
        // canonical history row, rather than a model-only node observation.
        expect(await canonical()).toEqual(baseline);
      }

      // Edit mode's ordinary commit affordance is Close token editor. A valid
      // Escape is also a commit, so neither is described as cancellation.
      await saveTokenForm(form);
      const committed = await waitForCanonicalWorkspace(
        guest,
        apiOrigin,
        workspaceId,
        (head) => head.headSeq > baseline.headSeq,
        linkId,
      );
      // One workspace action emits the token transaction and the one bound
      // page transaction. They share one action/Undo and one terminal receipt;
      // the actual-session regression fixes this publication count at two.
      expect(committed.headSeq).toBe(baseline.headSeq + 2);
      expect(committed.history).toHaveLength(baseline.history.length + 2);
      expect(committed.history.slice(0, -2)).toEqual(baseline.history);
      expect(committed.snapshotSha256).not.toBe(baseline.snapshotSha256);
      const final = {
        ...start,
        width: start.width + (poses[1] - INITIAL_WIDTH) * peerScale,
      };
      await waitForPaint(
        guest,
        MAGENTA,
        final,
        'token-off-page-committed-first',
      );
      await waitForPaint(
        guest,
        MAGENTA,
        final,
        'token-off-page-committed-second',
      );
      expect(await canonical()).toEqual(committed);

      await h.input.keyboard.press('Control+Z');
      await waitForPaint(guest, MAGENTA, start, 'token-off-page-one-undo');
      const undone = await waitForCanonicalWorkspace(
        guest,
        apiOrigin,
        workspaceId,
        (head) => head.headSeq > committed.headSeq,
        linkId,
      );
      expect(undone.headSeq).toBe(committed.headSeq + 1);
      expect(undone.history).toHaveLength(committed.history.length + 1);
      expect(
        (await readTokenChipLines(h, TOKEN_PATH)).find((line) =>
          line.startsWith('Value: '),
        ),
      ).toBe('Value: 100');
      await waitForActivePage(browser, authorPage);
      await waitForActivePage(guest, dependentPage);

      const abandoned = await openTokenForm(h, TOKEN_PATH);
      for (const width of [160, 200]) {
        await (await abandoned.property('Value')).typeValue(String(width));
        await (await abandoned.property('Value')).waitForValue(String(width));
        await abandoned.waitForOpen();
        await waitForPaint(
          guest,
          MAGENTA,
          {
            ...start,
            width: start.width + (width - INITIAL_WIDTH) * peerScale,
          },
          `token-off-page-abandon-held-${width}`,
        );
        expect(await canonical()).toEqual(undone);
      }
      // Edit mode has no Cancel button. An unsavable empty name is abandoned
      // on close. A space is typed through the same public field; its trimmed
      // name is empty, while the semantic kit correctly refuses empty typing.
      await (await abandoned.property('Name')).typeValue(' ');
      await (await abandoned.property('Name')).waitForValue(' ');
      expect(await canonical()).toEqual(undone);
      await (await abandoned.property('Close token editor')).click();
      await abandoned.waitForClosed();
      await waitForPaint(
        guest,
        MAGENTA,
        start,
        'token-off-page-abandoned-first',
      );
      await waitForPaint(
        guest,
        MAGENTA,
        start,
        'token-off-page-abandoned-second',
      );
      expect(await canonical()).toEqual(undone);
      expect(
        (await readTokenChipLines(h, TOKEN_PATH)).find((line) =>
          line.startsWith('Value: '),
        ),
      ).toBe('Value: 100');
      await waitForActivePage(browser, authorPage);
      await waitForActivePage(guest, dependentPage);
    });
  });
});
