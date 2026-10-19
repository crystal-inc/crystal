import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { browser, expect } from '@wdio/globals';
import { createHarness, type Harness } from '../index.ts';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import { artifactPath } from '../../config/paths.ts';
import { currentExecution } from '../core/runtime/execution.ts';
import { currentWebTopLevelContext } from '../core/input/transport/webContext.ts';
import { createTeamsOwner, createConfirmedE2EAccount } from './accounts.ts';
import {
  openTeamsBrowser,
  teamsUi,
  TEAMS_TIMEOUT,
  readCanonicalWorkspace,
  readPendingWorkspaceOperations,
  waitForCanonicalWorkspace,
  xpathLiteral,
  type TeamsBrowser,
} from './catalog.ts';
import { decodeRgbaImage } from '../editor/visual/pngComparison.ts';

export type Bounds = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;
export type Colour = readonly [number, number, number];
export const MAGENTA: Colour = [255, 0, 255];
export const GREEN: Colour = [0, 200, 83];
let evidenceScope = 'native-peer';
const evidenceRoot = () =>
  artifactPath(currentExecution(), 'live-collaboration', evidenceScope);

/** One final authored transaction must produce one durable revision and history row. */
export function assertSingleCanonicalCommit(
  before: Awaited<ReturnType<typeof readCanonicalWorkspace>>,
  after: Awaited<ReturnType<typeof readCanonicalWorkspace>>,
): void {
  expect(after.headSeq).toBe(before.headSeq + 1);
  expect(after.history).toHaveLength(before.history.length + 1);
  expect(after.history.slice(0, before.history.length)).toEqual(before.history);
}

export async function saveCollaborationEvidence(
  label: string,
  value: unknown,
): Promise<void> {
  await mkdir(evidenceRoot(), { recursive: true });
  await writeFile(
    resolve(evidenceRoot(), `${label}.json`),
    JSON.stringify(value, null, 2),
  );
}

export async function canvasBounds(driver: TeamsBrowser): Promise<Bounds> {
  return driver.execute(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('Actual editor canvas is missing');
    const { x, y, width, height } = canvas.getBoundingClientRect();
    return { x, y, width, height };
  });
}

/** Read the visible zoom control; painted fill bounds exclude chrome edges. */
export async function canvasScale(driver: TeamsBrowser): Promise<number> {
  return driver.execute(() => {
    const label = document
      .querySelector('[aria-label^="Open view options,"]')
      ?.getAttribute('aria-label');
    const match = label?.match(/, (\d+)%$/);
    if (!match) throw new Error('Actual canvas zoom must be visible');
    return Number(match[1]) / 100;
  });
}

export async function captureCanvas(driver: TeamsBrowser, label: string) {
  const [bounds, context] = await Promise.all([
    canvasBounds(driver),
    currentWebTopLevelContext(driver),
  ]);
  // Classic element screenshots activate a secondary Chrome window, which
  // legitimately cancels the author's held pointer through window blur.
  const screenshot = await driver.browsingContextCaptureScreenshot({
    context,
    origin: 'viewport',
    clip: {
      type: 'box',
      ...bounds,
    },
  });
  const png = Buffer.from(screenshot.data, 'base64');
  await mkdir(evidenceRoot(), { recursive: true });
  await writeFile(resolve(evidenceRoot(), `${label}.png`), png);
  return {
    image: decodeRgbaImage(png, label),
    bounds,
  };
}

export function colourBounds(
  capture: Awaited<ReturnType<typeof captureCanvas>>,
  colour: Colour,
): Bounds | null {
  const { image, bounds } = capture;
  let left = image.width,
    top = image.height,
    right = -1,
    bottom = -1,
    count = 0;
  // This subject and its two drag destinations stay in the exposed middle
  // half. A composited canvas screenshot also includes inspector paint swatches.
  for (let y = 0; y < image.height; y++)
    for (let x = Math.ceil(image.width * 0.25); x < image.width * 0.75; x++) {
      const offset = (y * image.width + x) * 4;
      if (
        colour.every(
          (channel, index) =>
            Math.abs(channel - image.data[offset + index]!) <= 6,
        )
      ) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
        count++;
      }
    }
  if (count < 100) return null;
  return {
    x: bounds.x + (left * bounds.width) / image.width,
    y: bounds.y + (top * bounds.height) / image.height,
    width: ((right - left + 1) * bounds.width) / image.width,
    height: ((bottom - top + 1) * bounds.height) / image.height,
  };
}

export function colourCount(
  capture: Awaited<ReturnType<typeof captureCanvas>>,
  colour: Colour,
  region: Bounds,
): number {
  const { image, bounds } = capture;
  let count = 0;
  const left = Math.max(
    0,
    Math.floor(((region.x - bounds.x) * image.width) / bounds.width),
  );
  const top = Math.max(
    0,
    Math.floor(((region.y - bounds.y) * image.height) / bounds.height),
  );
  const right = Math.min(
    image.width,
    Math.ceil(
      ((region.x + region.width - bounds.x) * image.width) / bounds.width,
    ),
  );
  const bottom = Math.min(
    image.height,
    Math.ceil(
      ((region.y + region.height - bounds.y) * image.height) / bounds.height,
    ),
  );
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const offset = (y * image.width + x) * 4;
      if (
        colour.every(
          (channel, index) =>
            Math.abs(channel - image.data[offset + index]!) <= 8,
        )
      )
        count++;
    }
  return count;
}

export async function waitForPaint(
  driver: TeamsBrowser,
  colour: Colour,
  expected: Bounds | null,
  label: string,
): Promise<Bounds> {
  let observed: Bounds | null = null;
  try {
    await driver.waitUntil(
      async () => {
        observed = colourBounds(await captureCanvas(driver, label), colour);
        return (
          observed !== null &&
          (expected === null ||
            (Math.abs(observed.x - expected.x) <= 2 &&
              Math.abs(observed.y - expected.y) <= 2 &&
              Math.abs(observed.width - expected.width) <= 2 &&
              Math.abs(observed.height - expected.height) <= 2))
        );
      },
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: `${label}: real canvas must paint ${JSON.stringify(expected)}; last ${JSON.stringify(observed)}`,
      },
    );
  } catch (error) {
    throw new Error(
      `${label}: expected painted bounds ${JSON.stringify(expected)}; observed ${JSON.stringify(observed)}`,
      { cause: error },
    );
  }
  return observed!;
}

/** Observe physical input only; never change product state or suppress events. */
export async function observeAuthorInput(driver: TeamsBrowser) {
  const outputRoot = evidenceRoot();
  await driver.execute(() => {
    const events: unknown[] = [];
    const names = [
      'keydown',
      'keyup',
      'pointerdown',
      'pointerup',
      'pointermove',
      'mousemove',
      'pointerlockchange',
      'pointerlockerror',
      'focus',
      'blur',
    ];
    const record = (event: Event) => {
      if (events.length >= 1000) return;
      const target = event.target instanceof Element ? event.target : null;
      events.push({
        type: event.type,
        trusted: event.isTrusted,
        time: performance.now(),
        target: target?.tagName ?? null,
        name: target?.getAttribute('aria-label') ?? null,
        focused: document.hasFocus(),
        key: event instanceof KeyboardEvent ? event.key : null,
        alt:
          event instanceof KeyboardEvent || event instanceof PointerEvent
            ? event.altKey
            : null,
        x: event instanceof PointerEvent ? event.clientX : null,
        y: event instanceof PointerEvent ? event.clientY : null,
        buttons: event instanceof MouseEvent ? event.buttons : null,
        movementX: event instanceof MouseEvent ? event.movementX : null,
        movementY: event instanceof MouseEvent ? event.movementY : null,
        screenX: event instanceof MouseEvent ? event.screenX : null,
        screenY: event instanceof MouseEvent ? event.screenY : null,
        locked: document.pointerLockElement !== null,
        permissionNotice:
          Array.from(document.querySelectorAll('[role="status"]'))
            .map((el) => el.textContent)
            .find(
              (text) =>
                text &&
                /verify this file|Editing is paused|View only|access could not/i.test(
                  text,
                ),
            ) ?? null,
      });
    };
    for (const name of names) window.addEventListener(name, record, true);
    let previousStatus = '';
    const readStatus = () => {
      const permissionNotice =
        Array.from(document.querySelectorAll('[role="status"]'))
          .map((el) => el.textContent)
          .find(
            (text) =>
              text &&
              /verify this file|Editing is paused|View only|access could not/i.test(
                text,
              ),
          ) ?? null;
      const width =
        document.querySelector<HTMLInputElement>('input[aria-label="Width"]')
          ?.value ?? null;
      const state = JSON.stringify({
        permissionNotice,
        width,
        focused: document.hasFocus(),
        locked: !!document.pointerLockElement,
      });
      if (state === previousStatus || events.length >= 1000) return;
      previousStatus = state;
      events.push({
        type: 'observed-ui-state',
        time: performance.now(),
        permissionNotice,
        width,
        focused: document.hasFocus(),
        locked: !!document.pointerLockElement,
      });
    };
    // Passive UI observation makes a brief authority pause visible even when
    // no pointer event occurs during the server's asynchronous access check.
    const statusObserver = new MutationObserver(readStatus);
    statusObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    readStatus();
    Reflect.set(window, '__collaborationInputEvidence', {
      events,
      stop: () => {
        statusObserver.disconnect();
        for (const name of names)
          window.removeEventListener(name, record, true);
      },
    });
  });
  return async () => {
    const events: unknown = await driver.execute(() => {
      const journal = Reflect.get(window, '__collaborationInputEvidence');
      if (!journal) return [];
      journal.stop();
      Reflect.deleteProperty(window, '__collaborationInputEvidence');
      return journal.events;
    });
    await mkdir(outputRoot, { recursive: true });
    await writeFile(
      resolve(outputRoot, 'author-input-events.json'),
      JSON.stringify(events, null, 2),
    );
  };
}

export interface LiveCollaborationPair {
  readonly h: Harness;
  readonly ui: ReturnType<typeof teamsUi>;
  readonly peer: ReturnType<typeof teamsUi>;
  readonly guest: TeamsBrowser;
  readonly workspaceId: string;
  readonly linkId: string;
  readonly start: Bounds;
  readonly ownerStart: Bounds;
  readonly collaboratorColour: Colour;
}

/** Creates through normal UI; owns two authenticated accounts and cleans up the observer/browser. */
export async function withLiveCollaboration(
  test: (pair: LiveCollaborationPair) => Promise<void>,
): Promise<void> {
  evidenceScope = `journey-${randomUUID()}`;
  const h = createHarness();
  const owner = await createTeamsOwner();
  console.info('[collaboration] real owner confirmed');
  const ui = teamsUi();
  await ui.navigate('/drafts');
  const path = await ui.createWorkspace();
  const workspaceId = path.split('/').at(-1)!;
  const stopObservingInput = await observeAuthorInput(browser);
  try {
    await browser.browsingContextActivate({
      context: await currentWebTopLevelContext(browser),
    });
    await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg:
        'New editor window must own actual input focus before rectangle creation',
    });
    await h.editor.selectTool('rectangle');
    const canvas = await canvasBounds(browser);
    const createAt = {
      x: Math.round(canvas.x + canvas.width * 0.5),
      y: Math.round(canvas.y + canvas.height * 0.25),
    };
    // The empty-document welcome surface covers the middle of the canvas. Use a
    // physically exposed point, then create through the actual rectangle tool.
    await browser.waitUntil(
      () =>
        browser.execute(
          (point: { x: number; y: number }) =>
            document.elementFromPoint(point.x, point.y)?.tagName === 'CANVAS',
          createAt,
        ),
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'Rectangle creation point must physically hit the actual canvas',
      },
    );
    await captureCanvas(browser, 'author-before-creation');
    await h.input.clickBounds({
      x: createAt.x - 1,
      y: createAt.y - 1,
      width: 2,
      height: 2,
    });
    const rectangle = browser.$(
      "//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']",
    );
    await rectangle.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
    await ui.activate(rectangle);
    expect(await (await h.editor.property('Width')).value()).toBe('100');
    expect(await (await h.editor.property('Height')).value()).toBe('100');
    console.info('[collaboration] actual discrete rectangle is 100 x 100');
    await captureCanvas(browser, 'author-after-creation');
    await browser.waitUntil(
      async () =>
        (await readPendingWorkspaceOperations(browser, workspaceId)).length ===
        0,
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg:
          'Created Rectangle must receive its actual publication receipt before the colour baseline',
      },
    );
    const beforeColour = await readCanonicalWorkspace(
      browser,
      readE2EAccount().apiOrigin,
      workspaceId,
    );
    await (await h.editor.property('Fill 1 color')).click();
    const hex = await h.editor.property('Hex color');
    await hex.setValue('#FF00FF');
    await hex.waitForValue('#FF00FF');
    await waitForCanonicalWorkspace(
      browser,
      readE2EAccount().apiOrigin,
      workspaceId,
      (head) => head.headSeq > beforeColour.headSeq,
    );
    await h.input.keyboard.press('Escape');
    await waitForPaint(browser, MAGENTA, null, 'author-colour-settled');
    await ui.activate(
      browser.$(
        `//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label=${xpathLiteral('Rectangle')}]`,
      ),
    );
    expect(await ui.control('Rename selected layer').getText()).toBe(
      'Rectangle',
    );
    await ui.click('Share');
    await ui.select(
      'Who can open this link',
      'Anyone with the link, signed in',
    );
    await ui.select('Link permission', 'Can edit');
    await h.input.clickControl(
      await ui.control('Save link access').getElement(),
    );
    await ui
      .field('Current sharing link')
      .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
    const editLink = String(await ui.field('Current sharing link').getValue());
    const linkId = new URL(editLink).searchParams.get('linkId')!;
    await h.input.clickControl(await ui.control('Close').getElement());
    const guest = await openTeamsBrowser();
    try {
      const viewport = await browser.execute(() => ({
        width: innerWidth,
        height: innerHeight,
        devicePixelRatio,
      }));
      await guest.setViewport(viewport);
      await createConfirmedE2EAccount(
        {
          email: `collaborator-${randomUUID()}@crystal.test`,
          password: `Pass-${randomUUID()}`,
        },
        guest,
      );
      const peer = teamsUi(guest);
      await peer.openLink(editLink);
      await peer.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guest
        .$(
          `//*[@role='tree'][@aria-label='Layer tree']//*[@role='treeitem'][@aria-label='Rectangle']`,
        )
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const roster = guest.$(
        `[aria-label='Collaborators'] [aria-label=${JSON.stringify(owner.email.split('@')[0])}]`,
      );
      await roster.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const colour = await guest.execute(
        (element: HTMLElement) => getComputedStyle(element).backgroundColor,
        (await roster.getElement()) as unknown as HTMLElement,
      );
      const channels = colour.match(/\d+/g)?.map(Number);
      if (!channels || channels.length < 3)
        throw new Error(
          `Collaborator avatar must expose its painted colour: ${colour}`,
        );
      const collaboratorColour: Colour = [
        channels[0]!,
        channels[1]!,
        channels[2]!,
      ];
      const start = await waitForPaint(guest, MAGENTA, null, 'peer-before');
      const ownerStart = await waitForPaint(
        browser,
        MAGENTA,
        start,
        'author-before',
      );
      console.info(
        '[collaboration] both real editor views hydrated, roster and magenta paint visible',
      );
      await test({
        h,
        ui,
        peer,
        guest,
        workspaceId,
        linkId,
        start,
        ownerStart,
        collaboratorColour,
      });
    } finally {
      await guest.deleteSession();
    }
  } finally {
    await stopObservingInput();
  }
}
