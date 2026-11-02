import { focusNativeCanvas } from '../../harness/teams/canvasReadiness.ts';
import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { currentWebTopLevelContext } from '../../harness/core/input/transport/webContext.ts';
import {
  readCanonicalWorkspace,
  waitForCanonicalWorkspace,
  TEAMS_TIMEOUT,
  xpathLiteral,
} from '../../harness/teams/catalog.ts';
import {
  captureCanvas,
  colourBounds,
  colourCount,
  waitForPaint,
  MAGENTA,
  GREEN,
  assertSingleCanonicalCommit,
  type Bounds,
} from '../../harness/teams/liveCollaboration.ts';
import {
  withNativeCollaboration,
  waitForNativePaint,
  captureNativeCanvas,
  continueNativeHeld,
  saveNativeEvidence,
} from '../../harness/teams/nativeCollaboration.ts';

const interior = (bounds: Bounds): Bounds => ({
  x: bounds.x + 15,
  y: bounds.y + 15,
  width: 50,
  height: 70,
});
function coverage(
  capture: Awaited<ReturnType<typeof captureCanvas>>,
  region: Bounds,
) {
  return (
    colourCount(capture, GREEN, region) /
    ((((region.width * region.height * capture.image.width) /
      capture.bounds.width) *
      capture.image.height) /
      capture.bounds.height)
  );
}

describe('Native and web collaboration through real server and Metal canvas', () => {
  it('COLLAB-NATIVE-001 — physical held native moves and duplicate reach web before commit; incoming web paint and native Undo preserve peer fill', async () => {
    await withNativeCollaboration(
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
        recordWireStage,
      }) => {
        const canonical = () =>
          readCanonicalWorkspace(
            guest,
            readE2EAccount().apiOrigin,
            workspaceId,
            linkId,
          );
        const settledAfter = (seq: number) =>
          waitForCanonicalWorkspace(
            guest,
            readE2EAccount().apiOrigin,
            workspaceId,
            (head) => head.headSeq > seq,
            linkId,
          );
        const baseline = await canonical();
        await saveNativeEvidence('canonical-baseline', baseline);
        const point = {
          x: Math.round(ownerStart.x + ownerStart.width / 2),
          y: Math.round(ownerStart.y + ownerStart.height / 2),
        };
        await focusNativeCanvas(point);
        await h.input.keyboard.press('v');
        const held = await h.input.beginDragBoundsBy(
          { x: point.x - 1, y: point.y - 1, width: 2, height: 2 },
          { x: 70, y: 0 },
        );
        const final = { ...start, x: start.x + 140 };
        try {
          await recordWireStage?.('after-begin-held');
          await recordWireStage?.('before-native-readback');
          try {
            await captureNativeCanvas('native-held-first');
          } finally {
            await recordWireStage?.('after-native-readback');
          }
          if (recordWireStage) {
            await recordWireStage('before-first-guest-screenshot');
            try {
              await captureCanvas(guest, 'web-native-held-first-probe');
            } finally {
              await recordWireStage('after-first-guest-screenshot');
            }
          }
          await waitForPaint(
            guest,
            MAGENTA,
            { ...start, x: start.x + 70 },
            'web-native-held-first',
          );
          const first = await canonical();
          expect(first).toEqual(baseline);
          await saveNativeEvidence('canonical-held-first', first);
          await continueNativeHeld(
            { x: point.x + 140, y: point.y },
            'native-held-continuation',
          );
          await waitForNativePaint(MAGENTA, final, 'native-held-second');
          await waitForPaint(guest, MAGENTA, final, 'web-native-held-second');
          const paint = await captureCanvas(
            guest,
            'web-native-cursor-selection',
          );
          expect(
            colourCount(paint, collaboratorColour, {
              x: final.x - 3,
              y: final.y - 3,
              width: final.width + 6,
              height: 6,
            }),
          ).toBeGreaterThan(10);
          expect(
            colourCount(paint, collaboratorColour, {
              x: point.x + 138,
              y: point.y - 2,
              width: 32,
              height: 36,
            }),
          ).toBeGreaterThan(5);
          const second = await canonical();
          expect(second).toEqual(baseline);
          await saveNativeEvidence('canonical-held-second', second);
        } finally {
          try {
            await recordWireStage?.('before-held-release');
          } finally {
            await held.release();
          }
        }
        const released = await settledAfter(baseline.headSeq);
        assertSingleCanonicalCommit(baseline, released);
        await saveNativeEvidence('canonical-native-release', released);
        for (const label of [
          'web-native-settled-first',
          'web-native-settled-second',
        ]) {
          const painted = colourBounds(
            await captureCanvas(guest, label),
            MAGENTA,
          );
          expect(painted).not.toBeNull();
          expect(Math.abs(painted!.x - final.x)).toBeLessThanOrEqual(2);
          expect(Math.abs(painted!.y - final.y)).toBeLessThanOrEqual(2);
        }
        await waitForNativePaint(MAGENTA, final, 'native-settled');
        await guest.browsingContextActivate({
          context: await currentWebTopLevelContext(guest),
        });
        await peer.activate(
          guest.$(
            `//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label=${xpathLiteral('Rectangle')}]`,
          ),
        );
        await peer.click('Fill 1 color');
        await peer.fill('Hex color', '#00C853');
        await peer.press('Enter');
        await peer.press('Escape');
        await waitForPaint(guest, GREEN, final, 'web-peer-fill');
        await waitForNativePaint(GREEN, final, 'native-peer-fill');
        const filled = await settledAfter(released.headSeq);
        await saveNativeEvidence('canonical-peer-fill', filled);
        await focusNativeCanvas({ x: point.x + 140, y: point.y });
        await h.input.keyboard.press('Meta+Z');
        await waitForPaint(guest, GREEN, start, 'web-native-author-undo');
        await waitForNativePaint(GREEN, start, 'native-author-undo');
        const undone = await settledAfter(filled.headSeq);
        await saveNativeEvidence('canonical-native-undo', undone);

        // A web guest owns a separate physical BiDi pointer; readback never activates native.
        const guestContext = await currentWebTopLevelContext(guest);
        await guest.browsingContextActivate({ context: guestContext });
        await peer.press('v');
        const incomingPoint = {
          x: Math.round(start.x + start.width / 2),
          y: Math.round(start.y + start.height / 2),
        };
        await guest.inputPerformActions({
          context: guestContext,
          actions: [
            {
              type: 'pointer',
              id: 'native-proof-web-peer',
              parameters: { pointerType: 'mouse' },
              actions: [
                {
                  type: 'pointerMove',
                  x: incomingPoint.x,
                  y: incomingPoint.y,
                  origin: 'viewport',
                },
                { type: 'pointerDown', button: 0 },
                {
                  type: 'pointerMove',
                  duration: 150,
                  x: incomingPoint.x + 70,
                  y: incomingPoint.y,
                  origin: 'viewport',
                },
              ],
            },
          ],
        });
        const incomingFinal = { ...start, x: start.x + 140 };
        try {
          await waitForNativePaint(
            GREEN,
            { ...start, x: start.x + 70 },
            'native-incoming-held-first',
          );
          expect(await canonical()).toEqual(undone);
          await guest.inputPerformActions({
            context: guestContext,
            actions: [
              {
                type: 'pointer',
                id: 'native-proof-web-peer',
                parameters: { pointerType: 'mouse' },
                actions: [
                  {
                    type: 'pointerMove',
                    duration: 150,
                    x: incomingPoint.x + 140,
                    y: incomingPoint.y,
                    origin: 'viewport',
                  },
                ],
              },
            ],
          });
          await waitForNativePaint(
            GREEN,
            incomingFinal,
            'native-incoming-held-second',
          );
          const incomingHead = await canonical();
          expect(incomingHead).toEqual(undone);
          await saveNativeEvidence('canonical-incoming-held', incomingHead);
        } finally {
          await guest.inputReleaseActions({ context: guestContext });
        }
        const incoming = await settledAfter(undone.headSeq);
        assertSingleCanonicalCommit(undone, incoming);
        await saveNativeEvidence('canonical-incoming-release', incoming);
        await waitForNativePaint(
          GREEN,
          incomingFinal,
          'native-incoming-settled-first',
        );
        await waitForNativePaint(
          GREEN,
          incomingFinal,
          'native-incoming-settled-second',
        );

        // The existing physical modifier transport retains Option across move-only calls.
        await ui.activate(
          browser.$(
            "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
          ),
        );
        const copyPoint = { x: point.x + 140, y: point.y };
        await focusNativeCanvas(copyPoint);
        await h.input.keyboard.press('v');
        const copyBaseline = await canonical();
        // The incoming move leaves the original near the inspector. Keep both
        // duplicate positions below it, fully exposed on the composed canvas.
        const firstCopy = { ...incomingFinal, y: incomingFinal.y + 140 },
          finalCopy = { ...incomingFinal, y: incomingFinal.y + 280 };
        const destinations = [incomingFinal, firstCopy, finalCopy];
        const exposed = (regions: readonly Bounds[]) =>
          regions.map((region) =>
            [
              [region.x + 2, region.y + 2],
              [region.x + region.width - 2, region.y + 2],
              [region.x + 2, region.y + region.height - 2],
              [region.x + region.width - 2, region.y + region.height - 2],
            ].every(
              ([x, y]) =>
                document.elementFromPoint(x!, y!)?.tagName === 'CANVAS',
            ),
          );
        const nativeExposed = await browser.execute(exposed, destinations);
        const guestExposed = await guest.execute(exposed, destinations);
        expect(nativeExposed).toEqual([true, true, true]);
        expect(guestExposed).toEqual([true, true, true]);
        await saveNativeEvidence('option-exposed-destinations', {
          destinations,
          nativeExposed,
          guestExposed,
        });
        const copy = await h.input.beginDragBoundsBy(
          { x: copyPoint.x - 1, y: copyPoint.y - 1, width: 2, height: 2 },
          { x: 0, y: 140 },
          { whileHolding: ['Alt'] },
        );
        const originalBody = interior(incomingFinal),
          firstCopyBody = interior(firstCopy),
          finalCopyBody = interior(finalCopy);
        const waitCopies = async (
          label: string,
          destination: Bounds,
          old?: Bounds,
        ) =>
          guest.waitUntil(
            async () => {
              const paint = await captureCanvas(guest, label);
              return (
                coverage(paint, originalBody) > 0.9 &&
                coverage(paint, destination) > 0.9 &&
                (old === undefined || coverage(paint, old) < 0.01)
              );
            },
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg: `${label}: web peer must paint distinct original and live Option duplicate`,
            },
          );
        try {
          await waitCopies('web-native-option-first', firstCopyBody);
          expect(await canonical()).toEqual(copyBaseline);
          const nativeFirstCopy = await captureNativeCanvas(
            'native-option-first',
          );
          expect(coverage(nativeFirstCopy, originalBody)).toBeGreaterThan(0.9);
          expect(coverage(nativeFirstCopy, firstCopyBody)).toBeGreaterThan(0.9);
          const continued = await continueNativeHeld(
            { x: copyPoint.x, y: copyPoint.y + 280 },
            'native-option-continuation',
          );
          expect(continued.finalPointerState.pressedModifiers).toEqual(['alt']);
          await waitCopies(
            'web-native-option-second',
            finalCopyBody,
            firstCopyBody,
          );
          expect(await canonical()).toEqual(copyBaseline);
          const nativeSecondCopy = await captureNativeCanvas(
            'native-option-second',
          );
          expect(coverage(nativeSecondCopy, originalBody)).toBeGreaterThan(0.9);
          expect(coverage(nativeSecondCopy, finalCopyBody)).toBeGreaterThan(
            0.9,
          );
          expect(coverage(nativeSecondCopy, firstCopyBody)).toBeLessThan(0.01);
        } finally {
          await copy.release();
        }
        const copied = await settledAfter(copyBaseline.headSeq);
        assertSingleCanonicalCommit(copyBaseline, copied);
        await saveNativeEvidence('canonical-option-release', copied);
        await guest.waitUntil(
          async () =>
            (
              await guest
                .$$(
                  "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
                )
                .getElements()
            ).length === 2,
          { timeout: TEAMS_TIMEOUT },
        );
        await waitCopies('web-native-option-settled-first', finalCopyBody);
        await waitCopies('web-native-option-settled-second', finalCopyBody);
        await focusNativeCanvas({
          x: Math.round(finalCopy.x + finalCopy.width / 2),
          y: Math.round(finalCopy.y + finalCopy.height / 2),
        });
        await h.input.keyboard.press('Meta+Z');
        await guest.waitUntil(
          async () => {
            const paint = await captureCanvas(guest, 'web-native-option-undo');
            return (
              (
                await guest
                  .$$(
                    "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
                  )
                  .getElements()
              ).length === 1 &&
              coverage(paint, originalBody) > 0.9 &&
              coverage(paint, finalCopyBody) < 0.01
            );
          },
          {
            timeout: TEAMS_TIMEOUT,
            timeoutMsg:
              'Native Undo must remove duplicate and retain web peer green fill',
          },
        );
        await waitForNativePaint(GREEN, incomingFinal, 'native-option-undo');
        await saveNativeEvidence(
          'canonical-final',
          await settledAfter(copied.headSeq),
        );
        console.info(
          '[native collaboration] both native held positions, web held incoming Metal positions, canonical invariance, Option duplicate, settlement and native Undo verified',
        );
      },
    );
  });
});
