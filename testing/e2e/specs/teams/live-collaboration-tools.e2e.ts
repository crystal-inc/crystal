import { browser, expect } from '@wdio/globals';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { currentWebTopLevelContext } from '../../harness/core/input/transport/webContext.ts';
import {
  TEAMS_TIMEOUT,
  readCanonicalWorkspace,
  waitForCanonicalWorkspace,
} from '../../harness/teams/catalog.ts';
import {
  withLiveCollaboration,
  waitForPaint,
  MAGENTA,
  canvasScale,
  assertSingleCanonicalCommit,
  type LiveCollaborationPair,
} from '../../harness/teams/liveCollaboration.ts';

async function focusAuthor() {
  await browser.browsingContextActivate({
    context: await currentWebTopLevelContext(browser),
  });
  await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
    timeout: TEAMS_TIMEOUT,
    timeoutMsg: 'Author must own the physical property gesture',
  });
}

async function namedControlBounds(name: string) {
  return browser.execute((name: string) => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button, label, [role="treeitem"]',
      ),
    ).filter(
      (el) =>
        (el.getAttribute('aria-label') === name ||
          el.textContent?.trim() === name) &&
        (name !== 'Rectangle' ||
          el.closest('[role="tree"][aria-label="Layer tree"]') !== null) &&
        el.getBoundingClientRect().height > 0,
    );
    if (candidates.length !== 1)
      throw new Error(
        `Expected one visible ${name}, found ${candidates.length}`,
      );
    const control = candidates[0]!;
    const { x, y, width, height } = control.getBoundingClientRect();
    if (
      !control.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      )
    )
      throw new Error(`${name} must own its click point`);
    return { x, y, width, height };
  }, name);
}

async function widthScrubLabel() {
  return browser.execute(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Width"]',
    );
    const label = input?.labels?.[0];
    if (!label || !label.textContent?.includes('W'))
      throw new Error('Width must expose its actual associated W drag label');
    const { x, y, width, height } = label.getBoundingClientRect();
    return { x, y, width, height };
  });
}

async function continuePointer(x: number, y: number) {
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
            x: Math.round(x),
            y: Math.round(y),
          },
        ],
      },
    ],
  });
}

// The localhost probe confirms normal relative movement in Chromium headless.
// Use that runtime for pointer-lock acceptance to isolate the OS pointer stream.
async function beginWidthScrub(
  h: LiveCollaborationPair['h'],
  label: Awaited<ReturnType<typeof widthScrubLabel>>,
) {
  const point = {
    x: Math.round(label.x + label.width / 2),
    y: Math.round(label.y + label.height / 2),
  };
  await browser.inputPerformActions({
    context: await currentWebTopLevelContext(browser),
    actions: [
      {
        type: 'pointer',
        id: 'crystal-mouse',
        parameters: { pointerType: 'mouse' },
        actions: [
          { type: 'pointerMove', origin: 'viewport', duration: 0, ...point },
          { type: 'pointerDown', button: 0 },
        ],
      },
    ],
  });
  try {
    await browser.waitUntil(
      () => browser.execute(() => document.pointerLockElement !== null),
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: 'Actual Width drag label must acquire pointer lock',
      },
    );
    await continuePointer(point.x + 35, point.y);
    return { release: () => h.input.releaseAll() };
  } catch (error) {
    await h.input.releaseAll();
    throw error;
  }
}

describe('Live collaboration for editor tools', () => {
  it('COLLAB-002 — inspector width scrub paints two held values without canonical writes, commits once and cancels/noops cleanly', async () => {
    await withLiveCollaboration(
      async ({ h, guest, workspaceId, linkId, start }) => {
        const canonical = () =>
          readCanonicalWorkspace(
            guest,
            readE2EAccount().apiOrigin,
            workspaceId,
            linkId,
          );
        await focusAuthor();
        const label = await widthScrubLabel();
        const point = {
          x: label.x + label.width / 2,
          y: label.y + label.height / 2,
        };
        const baseline = await canonical();
        const peerScale = await canvasScale(guest);
        const held = await beginWidthScrub(h, label);
        try {
          const width = await h.editor.property('Width');
          await browser.waitUntil(
            async () => Number(await width.value()) > 100,
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg:
                'Trusted pointer lock movement must scrub the actual width',
            },
          );
          const first = Number(await width.value());
          expect(first).toBe(135);
          await waitForPaint(
            guest,
            MAGENTA,
            { ...start, width: start.width + (first - 100) * peerScale },
            'width-scrub-held-first',
          );
          expect(await canonical()).toEqual(baseline);
          await continuePointer(point.x + 70, point.y);
          await browser.waitUntil(
            async () => Number(await width.value()) > first,
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg:
                'The same held width scrub must reach a second distinct value',
            },
          );
          const second = Number(await width.value());
          await waitForPaint(
            guest,
            MAGENTA,
            { ...start, width: start.width + (second - 100) * peerScale },
            'width-scrub-held-second',
          );
          expect(await canonical()).toEqual(baseline);
        } finally {
          await held.release();
        }
        const committed = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > baseline.headSeq,
          linkId,
        );
        assertSingleCanonicalCommit(baseline, committed);
        await h.input.keyboard.press('Control+Z');
        await waitForPaint(guest, MAGENTA, start, 'width-scrub-one-undo');
        await (await h.editor.property('Width')).waitForValue('100');
        const beforeCancel = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > committed.headSeq,
          linkId,
        );
        const cancelLabel = await widthScrubLabel();
        const cancel = await beginWidthScrub(h, cancelLabel);
        try {
          await browser.waitUntil(
            async () =>
              Number(await (await h.editor.property('Width')).value()) > 100,
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg:
                'Cancel case must actually preview a changed width before Escape',
            },
          );
          const cancelWidth = Number(
            await (await h.editor.property('Width')).value(),
          );
          await waitForPaint(
            guest,
            MAGENTA,
            { ...start, width: start.width + (cancelWidth - 100) * peerScale },
            'width-scrub-cancel-held-peer',
          );
          expect(await canonical()).toEqual(beforeCancel);
          await h.input.keyboard.press('Escape');
        } finally {
          await cancel.release();
        }
        await waitForPaint(guest, MAGENTA, start, 'width-scrub-cancel');
        await waitForPaint(guest, MAGENTA, start, 'width-scrub-cancel-settled');
        expect(await canonical()).toEqual(beforeCancel);
        await h.input.clickBounds(await namedControlBounds('Rectangle'));
        await browser
          .$('input[aria-label="Width"]')
          .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
        await h.input.clickBounds(await widthScrubLabel());
        await waitForPaint(guest, MAGENTA, start, 'width-scrub-noop');
        expect(await canonical()).toEqual(beforeCancel);
      },
    );
  });
  it('COLLAB-003 — resize handle paints two held sizes and commits as one undoable edit', async () => {
    await withLiveCollaboration(
      async ({ h, guest, workspaceId, linkId, start }) => {
        const canonical = () =>
          readCanonicalWorkspace(
            guest,
            readE2EAccount().apiOrigin,
            workspaceId,
            linkId,
          );
        await focusAuthor();
        await h.input.keyboard.press('v');
        await h.input.clickBounds({
          x: start.x - 50,
          y: start.y + start.height + 80,
          width: 2,
          height: 2,
        });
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
            timeoutMsg:
              'Empty-canvas click must clear the public layer selection',
          },
        );
        await h.input.clickBounds(
          await namedControlBounds('Show canvas settings'),
        );
        await browser
          .$('//button[normalize-space(.)="Preferences"]')
          .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
        await h.input.clickBounds(await namedControlBounds('Preferences'));
        const checked = await browser.execute(() => {
          const label = Array.from(document.querySelectorAll('label')).find(
            (el) =>
              el.textContent?.trim() === 'Adapt canvas for screen readers',
          );
          const input = label?.htmlFor
            ? document.getElementById(label.htmlFor)
            : null;
          if (!(input instanceof HTMLInputElement))
            throw new Error(
              'Canvas accessibility preference must expose its checkbox',
            );
          return input.checked;
        });
        if (!checked)
          await h.input.clickBounds(
            await namedControlBounds('Adapt canvas for screen readers'),
          );
        await browser
          .$('[data-canvas-accessibility-root]')
          .waitForExist({ timeout: TEAMS_TIMEOUT });
        await h.input.clickBounds(await namedControlBounds('Rectangle'));
        await browser
          .$(
            '[role="button"][aria-label="Rectangle — bottom right resize handle"]',
          )
          .waitForExist({ timeout: TEAMS_TIMEOUT });
        // Read the public accessibility handle as plain geometry. Passing a WDIO
        // element proxy into BiDi execute serializes its functions and is invalid.
        const bounds = await browser.execute(() => {
          const handle = document.querySelector<HTMLElement>(
            '[role="button"][aria-label="Rectangle — bottom right resize handle"]',
          );
          if (!handle)
            throw new Error('Selected rectangle must expose its resize handle');
          const { x, y, width, height } = handle.getBoundingClientRect();
          return { x, y, width, height };
        });
        const point = {
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
        };
        const baseline = await canonical();
        const peerScale = await canvasScale(guest);
        const held = await h.input.beginDragBoundsBy(bounds, { x: 30, y: 20 });
        const expectedSize = async () => ({
          ...start,
          width:
            start.width +
            (Number(await (await h.editor.property('Width')).value()) - 100) *
              peerScale,
          height:
            start.height +
            (Number(await (await h.editor.property('Height')).value()) - 100) *
              peerScale,
        });
        let last = start;
        try {
          await browser.waitUntil(
            async () =>
              Number(await (await h.editor.property('Width')).value()) > 100,
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg: 'Physical resize handle must change geometry',
            },
          );
          const first = await expectedSize();
          await waitForPaint(guest, MAGENTA, first, 'resize-held-first');
          expect(await canonical()).toEqual(baseline);
          await continuePointer(point.x + 60, point.y + 40);
          await browser.waitUntil(
            async () => (await expectedSize()).width > first.width,
            {
              timeout: TEAMS_TIMEOUT,
              timeoutMsg: 'Same held resize must reach a second size',
            },
          );
          last = await expectedSize();
          await waitForPaint(guest, MAGENTA, last, 'resize-held-second');
          expect(await canonical()).toEqual(baseline);
        } finally {
          await held.release();
        }
        const committed = await waitForCanonicalWorkspace(
          guest,
          readE2EAccount().apiOrigin,
          workspaceId,
          (head) => head.headSeq > baseline.headSeq,
          linkId,
        );
        assertSingleCanonicalCommit(baseline, committed);
        await waitForPaint(guest, MAGENTA, last, 'resize-settled-first');
        await waitForPaint(guest, MAGENTA, last, 'resize-settled-second');
        expect(await canonical()).toEqual(committed);
        await h.input.keyboard.press('Control+Z');
        await waitForPaint(guest, MAGENTA, start, 'resize-one-undo');
        await (await h.editor.property('Width')).waitForValue('100');
        await (await h.editor.property('Height')).waitForValue('100');
      },
    );
  });
});
