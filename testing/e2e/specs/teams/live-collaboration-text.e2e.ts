import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { currentWebTopLevelContext } from '../../harness/core/input/transport/webContext.ts';
import { classifyCanonicalFontAction } from '../../harness/teams/canonicalTextChanges.ts';
import {
  TEAMS_TIMEOUT,
  readCanonicalWorkspace,
  readPendingWorkspaceOperations,
  waitForCanonicalWorkspace,
} from '../../harness/teams/catalog.ts';
import {
  canvasBounds,
  canvasScale,
  captureCanvas,
  withLiveCollaboration,
  saveCollaborationEvidence,
  type Bounds,
  type Colour,
} from '../../harness/teams/liveCollaboration.ts';

type Raster = { count: number; x: number; width: number; height: number };
function raster(
  capture: Awaited<ReturnType<typeof captureCanvas>>,
  roi: Bounds,
  colour?: Colour,
): Raster {
  const { image, bounds } = capture;
  const sx = bounds.width / image.width,
    sy = bounds.height / image.height;
  let count = 0,
    left = image.width,
    right = -1,
    top = image.height,
    bottom = -1;
  const x0 = Math.max(0, Math.ceil((roi.x - bounds.x) / sx));
  const x1 = Math.min(image.width, (roi.x + roi.width - bounds.x) / sx);
  const y0 = Math.max(0, Math.ceil((roi.y - bounds.y) / sy));
  const y1 = Math.min(image.height, (roi.y + roi.height - bounds.y) / sy);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const offset = (y * image.width + x) * 4;
      const rgb = image.data.slice(offset, offset + 3);
      // Default text is #000000; <10 excludes the dark canvas and colored chrome.
      const matches = colour
        ? colour.every((v, i) => Math.abs(v - rgb[i]!) <= 8)
        : Math.max(...rgb) < 10;
      if (!matches) continue;
      count++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return count === 0
    ? { count, x: 0, width: 0, height: 0 }
    : {
        count,
        x: bounds.x + left * sx,
        width: (right - left + 1) * sx,
        height: (bottom - top + 1) * sy,
      };
}
async function waitRaster(
  guest: Parameters<typeof captureCanvas>[0],
  roi: Bounds,
  label: string,
  matches: (paint: Raster) => boolean,
  colour?: Colour,
) {
  let observed: Raster = { count: 0, x: 0, width: 0, height: 0 };
  await guest.waitUntil(
    async () => {
      observed = raster(await captureCanvas(guest, label), roi, colour);
      return matches(observed);
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: `${label}: actual canvas raster must satisfy the text probe`,
    },
  );
  return observed;
}
const poll = (read: () => Promise<boolean>, timeoutMsg: string) =>
  browser.waitUntil(read, { timeout: TEAMS_TIMEOUT, timeoutMsg });
const sameInk = (a: Raster, b: Raster) =>
  Math.abs(a.height - b.height) <= 2 && Math.abs(a.width - b.width) <= 2;

describe('Live text collaboration', () => {
  it('COLLAB-005 — peer text glyphs, transient caret/range and held font sizes', async () => {
    await withLiveCollaboration(async (pair) => {
      const { h, ui, guest, workspaceId, linkId } = pair;
      const { start, ownerStart, collaboratorColour } = pair;
      const api = readE2EAccount().apiOrigin;
      const canonical = () =>
        readCanonicalWorkspace(guest, api, workspaceId, linkId);
      const idle = () =>
        poll(
          async () =>
            (await readPendingWorkspaceOperations(browser, workspaceId))
              .length === 0,
          'Text publication receipts',
        );
      const advanced = (seq: number) =>
        waitForCanonicalWorkspace(
          guest,
          api,
          workspaceId,
          (head) => head.headSeq > seq,
          linkId,
        );
      await browser.browsingContextActivate({
        context: await currentWebTopLevelContext(browser),
      });
      await poll(
        () => browser.execute(() => document.hasFocus()),
        'Author physical focus',
      );
      await ui.activate(
        browser.$(
          "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
        ),
      );
      await h.input.keyboard.press('Backspace');
      await guest
        .$(
          "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
        )
        .waitForExist({ reverse: true, timeout: TEAMS_TIMEOUT });
      await h.editor.selectTool('text');
      const point = { x: ownerStart.x + 5, y: ownerStart.y + 5 };
      await poll(
        () =>
          browser.execute(
            (p: { x: number; y: number }) =>
              document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS',
            point,
          ),
        'Exposed text creation point',
      );
      await h.input.clickBounds({
        x: point.x - 1,
        y: point.y - 1,
        width: 2,
        height: 2,
      });
      await h.editor.text.waitForActive();
      const size = await h.editor.property('Size');
      // Use the creation tool's actual font size. An empty caret has no stored
      // text runs to format; the probe measures the glyphs produced by typing.
      const initialSize = Number(await size.value());
      expect(initialSize).toBeGreaterThan(0);
      await h.editor.text.waitForActive();
      const canvas = await canvasBounds(browser);
      await h.input.movePointerTo({
        x: canvas.x + canvas.width * 0.5 - 1,
        y: canvas.y + canvas.height * 0.1 - 1,
        width: 2,
        height: 2,
      });
      const scale = await canvasScale(guest);
      expect(await canvasScale(browser)).toBe(scale);
      const glyphRoi = {
        x: start.x + 8,
        y: start.y + 8,
        width: 220 * scale,
        height: 100 * scale,
      };
      const ink = (label: string, test: (paint: Raster) => boolean) =>
        waitRaster(guest, glyphRoi, label, test);
      await idle();
      const beforeTyping = await canonical();
      expect(
        raster(await captureCanvas(guest, 'text-empty-control'), glyphRoi)
          .count,
      ).toBe(0);
      await h.editor.text.type('MM');
      await h.editor.text.waitForContent('MM');
      const typedFirst = await advanced(beforeTyping.headSeq);
      const firstGlyphs = await ink(
        'text-typed-MM',
        (paint) => paint.count > 20,
      );
      await h.editor.text.type('WW');
      await h.editor.text.waitForContent('MMWW');
      await advanced(typedFirst.headSeq);
      const typedGlyphs = await ink(
        'text-typed-MMWW',
        (paint) =>
          paint.width > firstGlyphs.width + 4 * scale &&
          paint.count > firstGlyphs.count,
      );
      await idle();
      const beforeChrome = await canonical();
      // Interior crop excludes the same-colored outer node box and name badge.
      const chromeRoi = {
        x: start.x + 8,
        y: start.y + 8,
        width:
          Number(await (await h.editor.property('Width')).value()) * scale - 6,
        height:
          Number(await (await h.editor.property('Height')).value()) * scale - 6,
      };
      expect(chromeRoi.width).toBeGreaterThan(6);
      expect(chromeRoi.height).toBeGreaterThan(6);
      const chrome = (label: string, test: (paint: Raster) => boolean) =>
        waitRaster(guest, chromeRoi, label, test, collaboratorColour);
      const narrow = (paint: Raster) => paint.count > 5 && paint.width <= 3;
      await h.editor.text.placeCursor(1);
      const caretFirst = await chrome('text-peer-caret-first', narrow);
      expect(await canonical()).toEqual(beforeChrome);
      await h.editor.text.placeCursor(3);
      const caretSecond = await chrome(
        'text-peer-caret-second',
        (paint) => narrow(paint) && paint.x > caretFirst.x + 4 * scale,
      );
      expect(await canonical()).toEqual(beforeChrome);
      await h.editor.text.selectRange(1, 3);
      await chrome(
        'text-peer-range',
        (paint) =>
          paint.count > 10 &&
          Math.abs(paint.x - caretFirst.x) <= 2 &&
          Math.abs(paint.x + paint.width - caretSecond.x) <= 3,
      );
      expect(await canonical()).toEqual(beforeChrome);
      await h.input.keyboard.press('Escape');
      await h.editor.text.waitForInactive();
      await idle();
      const beforeScrub = await canonical();
      const beforeDiagnostic = await readCanonicalWorkspace(
        guest,
        api,
        workspaceId,
        linkId,
        beforeScrub.headSeq,
      );
      const { diagnostics: beforeBytes, ...beforeObserved } = beforeDiagnostic;
      expect(beforeBytes).toBeDefined();
      expect(beforeObserved).toEqual(beforeScrub);
      await saveCollaborationEvidence(
        'text-before-scrub-canonical',
        beforeDiagnostic,
      );
      const label = await browser.execute(() => {
        const labels = Array.from(
          document.querySelectorAll<HTMLLabelElement>('label'),
        ).filter(
          (el) =>
            el.textContent?.trim() === 'Size' &&
            el.control instanceof HTMLInputElement &&
            el.getBoundingClientRect().height > 0,
        );
        if (labels.length !== 1)
          throw new Error('Size needs one visible drag label');
        const { x, y, width, height } = labels[0]!.getBoundingClientRect();
        return { x, y, width, height };
      });
      const scrubAt = {
        x: label.x + label.width / 2,
        y: label.y + label.height / 2,
      };
      let previous = typedGlyphs;
      const held = await h.input.beginDragBoundsBy(label, { x: 0, y: 0 });
      try {
        await poll(
          () => browser.execute(() => document.pointerLockElement !== null),
          'Size pointer lock',
        );
        for (const delta of [12, 24]) {
          // Continue the same held pointer source. The ordinary standalone
          // move helper releases all actions after its program completes.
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
                    origin: 'viewport',
                    duration: 0,
                    x: Math.round(scrubAt.x + delta),
                    y: Math.round(scrubAt.y),
                  },
                ],
              },
            ],
          });
          await size.waitForValue(String(initialSize + delta));
          previous = await ink(
            `text-font-held-${initialSize + delta}`,
            (paint) =>
              paint.height > previous.height + 2 * scale &&
              paint.count > previous.count,
          );
          expect(await canonical()).toEqual(beforeScrub);
        }
      } finally {
        await held.release();
      }
      await advanced(beforeScrub.headSeq);
      await idle();
      for (const label of ['text-settled-1', 'text-settled-2'])
        await ink(label, (paint) => sameInk(paint, previous));
      await idle();
      const committedDiagnostic = await readCanonicalWorkspace(
        guest,
        api,
        workspaceId,
        linkId,
        beforeScrub.headSeq,
      );
      await saveCollaborationEvidence(
        'text-after-scrub-canonical',
        committedDiagnostic,
      );
      const forward = classifyCanonicalFontAction(
        beforeDiagnostic,
        committedDiagnostic,
        {
          text: 'MMWW',
          beforeFontSize: initialSize,
          afterFontSize: initialSize + 24,
          actorCount: 2,
          expectedGeometry: {
            width: Number(await (await h.editor.property('Width')).value()),
            height: Number(await (await h.editor.property('Height')).value()),
          },
        },
      );
      await saveCollaborationEvidence(
        'text-font-action-classification',
        forward,
      );
      const { diagnostics: committedBytes, ...committed } = committedDiagnostic;
      expect(committedBytes).toBeDefined();
      expect(await canonical()).toEqual(committed);
      await h.input.keyboard.press('Control+Z');
      await size.waitForValue(String(initialSize));
      await ink('text-font-one-undo', (paint) => sameInk(paint, typedGlyphs));
      await advanced(committed.headSeq);
      await idle();
      const undoneDiagnostic = await readCanonicalWorkspace(
        guest,
        api,
        workspaceId,
        linkId,
        committed.headSeq,
      );
      const reverse = classifyCanonicalFontAction(
        committedDiagnostic,
        undoneDiagnostic,
        {
          ...forward.target,
          text: 'MMWW',
          beforeFontSize: initialSize + 24,
          afterFontSize: initialSize,
          actorCount: 2,
          expectedGeometry: forward.before.geometry,
        },
      );
      await saveCollaborationEvidence('text-font-undo-classification', reverse);
      expect(Number(await (await h.editor.property('Width')).value())).toBe(
        forward.before.geometry.width,
      );
      expect(Number(await (await h.editor.property('Height')).value())).toBe(
        forward.before.geometry.height,
      );
    });
  });
});
