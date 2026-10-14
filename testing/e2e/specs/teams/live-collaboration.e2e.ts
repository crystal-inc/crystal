import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { currentWebTopLevelContext } from '../../harness/core/input/transport/webContext.ts';
import {
  TEAMS_TIMEOUT,
  readCanonicalWorkspace,
  waitForCanonicalWorkspace,
  xpathLiteral,
} from '../../harness/teams/catalog.ts';
import {
  withLiveCollaboration,
  captureCanvas,
  colourBounds,
  colourCount,
  waitForPaint,
  MAGENTA,
  GREEN,
  assertSingleCanonicalCommit,
  type Bounds,
} from '../../harness/teams/liveCollaboration.ts';

describe('Live collaboration through real server and canvas', () => {
  it('COLLAB-001 — peer paints held moves and Option duplicate before commit; settlement and author Undo preserve peer fill', async () => {
    await withLiveCollaboration(
      async ({
        h,
        ui,
        peer,
        guest,
        workspaceId,
        linkId,
        start,
        ownerStart,
        collaboratorColour,
      }) => {
        const baseline = await readCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          linkId,
        );
        await browser.browsingContextActivate({
          context: await currentWebTopLevelContext(browser),
        });
        await browser.waitUntil(
          () => browser.execute(() => document.hasFocus()),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Author window must own actual keyboard focus before the first held gesture',
          },
        );
        const point = {
          x: Math.round(ownerStart.x + ownerStart.width / 2),
          y: Math.round(ownerStart.y + ownerStart.height / 2),
        };
        await browser.waitUntil(
          () =>
            browser.execute(
              (point: { x: number; y: number }) =>
                document.elementFromPoint(point.x, point.y)?.tagName ===
                'CANVAS',
              point,
            ),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Held move must physically hit the exposed author canvas',
          },
        );
        await h.input.keyboard.press('v');
        const held = await h.input.beginDragBoundsBy(
          { x: point.x - 1, y: point.y - 1, width: 2, height: 2 },
          { x: 70, y: 0 },
        );
        const final = { ...start, x: start.x + 140 };
        try {
          await captureCanvas(browser, 'author-held-first');
          await waitForPaint(
            guest,
            MAGENTA,
            { ...start, x: start.x + 70 },
            'peer-held-first',
          );
          expect(
            await readCanonicalWorkspace(
              guest,
              readE2EAccount().apiOrigin,
              workspaceId,
              linkId,
            ),
          ).toEqual(baseline);
          // Continue the same physical BiDi mouse while the harness's held lease owns release.
          await browser.inputPerformActions({
            context: await currentWebTopLevelContext(browser),
            actions: [
              {
                type: 'pointer',
                id: 'crystal-mouse',
                parameters: { pointerType: 'mouse' },
                actions: [
                  {
                    type: 'pointerMove',
                    duration: 150,
                    x: point.x + 140,
                    y: point.y,
                    origin: 'viewport',
                  },
                ],
              },
            ],
          });
          await captureCanvas(browser, 'author-held-second');
          await waitForPaint(guest, MAGENTA, final, 'peer-held-second');
          const heldPaint = await captureCanvas(guest, 'peer-held-chrome');
          expect(
            colourCount(heldPaint, collaboratorColour, {
              x: final.x - 3,
              y: final.y - 3,
              width: final.width + 6,
              height: 6,
            }),
          ).toBeGreaterThan(10);
          expect(
            colourCount(heldPaint, collaboratorColour, {
              x: point.x + 138,
              y: point.y - 2,
              width: 32,
              height: 36,
            }),
          ).toBeGreaterThan(5);
          expect(
            await readCanonicalWorkspace(
              guest,
              readE2EAccount().apiOrigin,
              workspaceId,
              linkId,
            ),
          ).toEqual(baseline);
        } finally {
          await held.release();
        }

        const released = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > baseline.headSeq,
          linkId,
        );
        assertSingleCanonicalCommit(baseline, released);
        for (const label of ['peer-released-first', 'peer-released-second']) {
          const released = colourBounds(
            await captureCanvas(guest, label),
            MAGENTA,
          );
          expect(released).not.toBeNull();
          expect(Math.abs(released!.x - final.x)).toBeLessThanOrEqual(2);
          expect(Math.abs(released!.y - final.y)).toBeLessThanOrEqual(2);
        }
        await peer.activate(
          guest.$(
            `//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label=${xpathLiteral('Rectangle')}]`,
          ),
        );
        await peer.click('Fill 1 color');
        await peer.fill('Hex color', '#00C853');
        await peer.press('Enter');
        await peer.press('Escape');
        await waitForPaint(guest, GREEN, final, 'peer-colour-commit');
        await waitForPaint(browser, GREEN, final, 'author-peer-colour');
        const filled = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > released.headSeq,
          linkId,
        );
        await browser.browsingContextActivate({
          context: await currentWebTopLevelContext(browser),
        });
        await h.input.keyboard.press('Control+Z');
        await waitForPaint(guest, GREEN, start, 'peer-author-undo');
        await waitForPaint(browser, GREEN, start, 'author-undo');

        const copyBaseline = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > filled.headSeq,
          linkId,
        );
        await browser.browsingContextActivate({
          context: await currentWebTopLevelContext(browser),
        });
        expect(await ui.control('Rename selected layer').getText()).toBe(
          'Rectangle',
        );
        expect(await (await h.editor.property('Width')).value()).toBe('100');
        expect(await (await h.editor.property('Height')).value()).toBe('100');
        await browser.waitUntil(
          () => browser.execute(() => document.hasFocus()),
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'The author must own actual keyboard focus before the Option modifier',
          },
        );
        const copy = await h.input.beginDragBoundsBy(
          { x: point.x - 1, y: point.y - 1, width: 2, height: 2 },
          { x: 140, y: 0 },
          { whileHolding: ['Alt'] },
        );
        const originalInterior = {
          x: start.x + 15,
          y: start.y + 15,
          width: 50,
          height: 70,
        };
        const firstCopyInterior = {
          ...originalInterior,
          x: originalInterior.x + 140,
        };
        const regionCoverage = (
          capture: Awaited<ReturnType<typeof captureCanvas>>,
          region: Bounds,
        ) =>
          colourCount(capture, GREEN, region) /
          ((((region.width * region.height * capture.image.width) /
            capture.bounds.width) *
            capture.image.height) /
            capture.bounds.height);
        const copyInterior = {
          ...originalInterior,
          x: originalInterior.x + 210,
        };
        try {
          await captureCanvas(browser, 'author-option-held-first');
          await guest.waitUntil(
            async () => {
              const capture = await captureCanvas(
                guest,
                'peer-option-held-first',
              );
              return (
                regionCoverage(capture, originalInterior) > 0.9 &&
                regionCoverage(capture, firstCopyInterior) > 0.9
              );
            },
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg:
                'Option drag must paint separate original and translated duplicate bodies before pointer release',
            },
          );
          expect(
            await readCanonicalWorkspace(
              guest,
              readE2EAccount().apiOrigin,
              workspaceId,
              linkId,
            ),
          ).toEqual(copyBaseline);
          await browser.inputPerformActions({
            context: await currentWebTopLevelContext(browser),
            actions: [
              {
                type: 'pointer',
                id: 'crystal-mouse',
                parameters: { pointerType: 'mouse' },
                actions: [
                  {
                    type: 'pointerMove',
                    duration: 150,
                    x: point.x + 210,
                    y: point.y,
                    origin: 'viewport',
                  },
                ],
              },
            ],
          });
          await guest.waitUntil(
            async () => {
              const capture = await captureCanvas(
                guest,
                'peer-option-held-second',
              );
              return (
                regionCoverage(capture, originalInterior) > 0.9 &&
                regionCoverage(capture, copyInterior) > 0.9 &&
                regionCoverage(capture, firstCopyInterior) < 0.01
              );
            },
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg:
                'Continued Option drag must move only the duplicate, retain the original, and clear its earlier preview position',
            },
          );
          expect(
            await readCanonicalWorkspace(
              guest,
              readE2EAccount().apiOrigin,
              workspaceId,
              linkId,
            ),
          ).toEqual(copyBaseline);
        } finally {
          await copy.release();
        }

        const copyCommitted = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > copyBaseline.headSeq,
          linkId,
        );
        assertSingleCanonicalCommit(copyBaseline, copyCommitted);
        await guest.waitUntil(
          async () =>
            (
              await guest
                .$$(
                  "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
                )
                .getElements()
            ).length === 2,
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Settled Option drag must expose exactly two canonical Rectangle layers',
          },
        );
        for (const label of [
          'peer-option-released-first',
          'peer-option-released-second',
        ]) {
          const capture = await captureCanvas(guest, label);
          expect(regionCoverage(capture, originalInterior)).toBeGreaterThan(
            0.9,
          );
          expect(regionCoverage(capture, copyInterior)).toBeGreaterThan(0.9);
        }
        await browser.browsingContextActivate({
          context: await currentWebTopLevelContext(browser),
        });
        await h.input.keyboard.press('Control+Z');
        await guest.waitUntil(
          async () => {
            const capture = await captureCanvas(guest, 'peer-option-undo');
            const layers = await guest
              .$$(
                "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
              )
              .getElements();
            return (
              layers.length === 1 &&
              regionCoverage(capture, originalInterior) > 0.9 &&
              regionCoverage(capture, copyInterior) < 0.01
            );
          },
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'One author Undo removes the duplicate while retaining the original peer-authored green fill',
          },
        );
      },
    );
  });
});
