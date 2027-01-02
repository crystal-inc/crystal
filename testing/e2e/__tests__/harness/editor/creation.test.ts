import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { noopInput } from '../core/input/_fakeInput.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  createCreationActions,
  selectFramePreset,
  waitForCompletedCreation,
} from '../../../harness/editor/creation.ts';
import type { CanvasHarness } from '../../../harness/editor/canvas.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

test('embedded editor waits for contextual panels without clicking a manual toggle', async () => {
  const states = [true, false];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('Editor tools'))
          return [{ elementId: 'tools' }];
        assert.equal(selector, webNameSelector('Inspector'));
        return [
          { elementId: 'inspector', isDisplayed: async () => states.shift() },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        return (await condition()) || condition();
      },
    },
    false,
  );
  const editor = createCreationActions(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    noopInput(),
    {} as CanvasHarness,
  );
  await editor.setPanels('open');
  assert.deepEqual(states, [true, false]);
  await editor.setPanels('closed');
  assert.deepEqual(states, []);
});

/**
 * The accessibility bridge does not activate a menu item by name: the menu
 * opens and nothing fires. Picking a sub-tool therefore has to say so, and that
 * is what this pins: the mechanism is covered elsewhere, this is the call site
 * asking for it. It cost a full macOS run to find the first time.
 */
test('Mac2 picks a sub-tool by aiming, because a menu item cannot be named', async () => {
  const activations: Array<{ elementId: string; options: unknown }> = [];
  const present = new Map<string, string>([
    ['Shapes menu', 'shapes-menu-trigger'],
    ['Shapes options', 'shapes-popup'],
    ['Rectangle', 'rectangle-row'],
  ]);
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        const match = /title == '(.+)'/.exec(selector);
        const elementId =
          match?.[1] === undefined ? undefined : present.get(match[1]);
        if (elementId === undefined) return [];
        return [
          {
            elementId,
            async getTagName() {
              return 'button';
            },
            async $$() {
              return [
                {
                  elementId: 'rectangle-row',
                  async getTagName() {
                    return 'button';
                  },
                },
              ];
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
    },
    false,
  );

  const input = noopInput();
  input.clickControl = async (element, options) => {
    activations.push({ elementId: element.elementId, options });
  };

  await createCreationActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
    {} as CanvasHarness,
  ).selectTool('rectangle');

  const row = activations.at(-1);
  assert.equal(row?.elementId, 'rectangle-row');
  assert.deepEqual(row?.options, { mustBeAimed: 'menu-item' });
});

test('frame preset selection activates the one button with the exact visible name and size', async () => {
  const activated: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('Create Frame')) {
          return [{ elementId: 'create-frame-heading' }];
        }
        assert.equal(selector, 'button');
        return [
          {
            elementId: 'other-preset',
            async getText() {
              return 'iPhone 16 Pro\n402 × 874';
            },
          },
          {
            elementId: 'iphone-16-preset',
            async getText() {
              return 'iPhone 16\n393 × 852';
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const input = noopInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
  };

  await selectFramePreset(WEB_TARGET, WEB_CHROMIUM_PROFILE, input, {
    name: 'iPhone 16',
    width: 393,
    height: 852,
  });

  assert.deepEqual(activated, ['iphone-16-preset']);
});

class PublishedElement {
  readonly dataset: { canvasView?: string } = {};
  readonly attributes = new Map<string, string>();
  readonly children = new Map<string, PublishedElement[]>();

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  querySelectorAll(selector: string): PublishedElement[] {
    return this.children.get(selector) ?? [];
  }
}

function creationPublications() {
  const document = new PublishedElement();
  const toolbar = new PublishedElement();
  const move = new PublishedElement();
  const main = new PublishedElement();
  const side = new PublishedElement();
  const mainMirror = new PublishedElement();
  const sideMirror = new PublishedElement();
  main.dataset.canvasView = 'main-canvas';
  side.dataset.canvasView = 'side-view';
  toolbar.children.set('button[aria-label="Move"]', [move]);
  main.children.set(
    '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
    [mainMirror],
  );
  side.children.set(
    '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
    [sideMirror],
  );
  document.children.set('[role="toolbar"][aria-label="Editor tools"]', [
    toolbar,
  ]);
  document.children.set('[data-canvas-view]', [main, side]);
  return { document, toolbar, move, main, side, mainMirror, sideMirror };
}

function installCreationPublications(
  screen: ReturnType<typeof creationPublications>,
  publish: (poll: number) => void,
  maxPolls = 4,
) {
  let polls = 0;
  _setGlobal(
    'browser',
    {
      async execute<T>(
        read: (viewId: string, toolbarName: string) => T,
        viewId: string,
        toolbarName: string,
      ): Promise<T> {
        publish(++polls);
        const previous = Object.getOwnPropertyDescriptor(
          globalThis,
          'document',
        );
        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          value: screen.document,
        });
        try {
          return read(viewId, toolbarName);
        } finally {
          if (previous) Object.defineProperty(globalThis, 'document', previous);
          else Reflect.deleteProperty(globalThis, 'document');
        }
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { timeoutMsg: string },
      ) {
        for (let attempt = 0; attempt < maxPolls; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
  return () => polls;
}

test('completed creation waits for Move and its Side mirror despite a ready Main mirror', async () => {
  const screen = creationPublications();
  const polls = installCreationPublications(screen, (poll) => {
    screen.move.attributes.set('aria-pressed', poll > 1 ? 'true' : 'false');
    if (poll === 2) screen.sideMirror.attributes.set('aria-busy', 'true');
    else screen.sideMirror.attributes.delete('aria-busy');
  });

  await waitForCompletedCreation('side-view');

  assert.equal(polls(), 3);
});

test('completed creation ignores a busy mirror belonging to Main', async () => {
  const screen = creationPublications();
  screen.move.attributes.set('aria-pressed', 'true');
  screen.mainMirror.attributes.set('aria-busy', 'true');
  screen.sideMirror.attributes.set('aria-busy', 'false');
  const polls = installCreationPublications(screen, () => {});

  await waitForCompletedCreation('side-view');

  assert.equal(polls(), 1);
});

test('completed creation cannot use Main when its Side view or mirror is missing', async () => {
  const screen = creationPublications();
  screen.move.attributes.set('aria-pressed', 'true');
  const mirrorSelector =
    '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]';
  const polls = installCreationPublications(screen, (poll) => {
    screen.document.children.set(
      '[data-canvas-view]',
      poll === 1 ? [screen.main] : [screen.main, screen.side],
    );
    screen.side.children.set(
      mirrorSelector,
      poll < 3 ? [] : [screen.sideMirror],
    );
  });

  await waitForCompletedCreation('side-view');

  assert.equal(polls(), 3);
});

test('completed creation re-resolves a replaced Side view instead of retaining its old mirror', async () => {
  const screen = creationPublications();
  screen.move.attributes.set('aria-pressed', 'true');
  screen.sideMirror.attributes.set('aria-busy', 'true');
  const replacement = new PublishedElement();
  replacement.dataset.canvasView = 'side-view';
  replacement.children.set(
    '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
    [new PublishedElement()],
  );
  const polls = installCreationPublications(screen, (poll) => {
    if (poll === 2)
      screen.document.children.set('[data-canvas-view]', [
        screen.main,
        replacement,
      ]);
  });

  await waitForCompletedCreation('side-view');

  assert.equal(polls(), 2);
});

test('completed creation reports a missing owning view instead of succeeding on Main', async () => {
  const screen = creationPublications();
  screen.move.attributes.set('aria-pressed', 'true');
  screen.document.children.set('[data-canvas-view]', [screen.main]);
  const polls = installCreationPublications(screen, () => {}, 2);

  await assert.rejects(
    waitForCompletedCreation('side-view'),
    /Timed out waiting for completed creation in canvas view "side-view".*"viewCount":0/,
  );

  assert.equal(polls(), 2);
});

for (const duplicate of ['view', 'mirror'] as const) {
  test(`completed creation rejects a duplicated Side ${duplicate}`, async () => {
    const screen = creationPublications();
    screen.move.attributes.set('aria-pressed', 'true');
    if (duplicate === 'view')
      screen.document.children.set('[data-canvas-view]', [
        screen.main,
        screen.side,
        screen.side,
      ]);
    else
      screen.side.children.set(
        '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        [screen.sideMirror, new PublishedElement()],
      );
    const polls = installCreationPublications(screen, () => {});

    await assert.rejects(
      waitForCompletedCreation('side-view'),
      /Expected one canvas (view|mirror for) "side-view", found 2/,
    );

    assert.equal(polls(), 1);
  });
}
