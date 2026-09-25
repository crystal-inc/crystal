import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  createContextMenu,
  type ContextMenuHarness,
  type ContextMenuInput,
} from '../../../harness/editor/contextMenu.ts';

const MENU_PANEL_SELECTOR = '[role="menu"]';
const MENU_ROW_SELECTOR = '[role="menuitem"]';
const OPEN_SUBMENU_TRIGGER_SELECTOR =
  '[role="menuitem"][aria-haspopup="menu"][aria-expanded="true"]';

const ROOT_PANEL_ID = 'root-menu';
/** The control a spec right-clicks. Its identity is all the harness needs. */
const CHIP = Object.freeze({ elementId: 'token-chip' });

interface FakeRowSpec {
  readonly label: string;
  readonly renderedText?: string;
  /** The panel this row opens — present only on a submenu trigger. */
  readonly opens?: string;
}

interface FakePanelSpec {
  readonly id: string;
  readonly rows: readonly FakeRowSpec[];
}

/**
 * The shape `buildApplyMenu` produces for a `dimension` token: two grouped
 * submenus plus flat leaves beside them. Nothing here knows it is about Tokens
 * — it is the menu STRUCTURE the harness has to walk.
 */
const APPLY_MENU: readonly FakePanelSpec[] = [
  {
    id: ROOT_PANEL_ID,
    rows: [
      { label: 'Sizing', opens: 'sizing-menu' },
      { label: 'Spacing', opens: 'spacing-menu' },
      { label: 'Apply to Stroke width' },
      { label: 'Edit' },
    ],
  },
  {
    id: 'sizing-menu',
    rows: [
      { label: 'Apply to All' },
      { label: 'Apply to Width' },
      { label: 'Apply to Height' },
    ],
  },
  { id: 'spacing-menu', rows: [{ label: 'Apply to Gap' }] },
];

interface FakeMenu {
  readonly activated: string[];
  rightClick(): void;
  escape(): void;
  activate(elementId: string): void;
  openPanels(): readonly FakePanelSpec[];
  isOpen(id: string): boolean;
  forceOpen(id: string): void;
}

/**
 * A menu that behaves the way the ui-kit `ContextMenu` behaves: a submenu opens
 * when its trigger is activated, Escape closes the innermost open level, and
 * choosing a leaf collapses the whole tree.
 */
function fakeMenu(specs: readonly FakePanelSpec[]): FakeMenu {
  const openOrder: string[] = [];
  const activated: string[] = [];
  const panelSpec = (id: string): FakePanelSpec | undefined =>
    specs.find((panel) => panel.id === id);
  const open = (id: string): void => {
    if (!openOrder.includes(id)) openOrder.push(id);
  };

  return {
    activated,
    rightClick: () => open(ROOT_PANEL_ID),
    escape: () => {
      openOrder.pop();
    },
    activate(elementId: string): void {
      activated.push(elementId);
      const separator = elementId.indexOf('::');
      const panel = panelSpec(elementId.slice(0, separator));
      const row = panel?.rows.find(
        (candidate) => candidate.label === elementId.slice(separator + 2),
      );
      if (row === undefined) {
        throw new Error(`Fake menu has no row ${JSON.stringify(elementId)}`);
      }
      if (row.opens !== undefined) {
        open(row.opens);
        return;
      }
      openOrder.length = 0;
    },
    openPanels: () =>
      openOrder.flatMap((id) => {
        const panel = panelSpec(id);
        return panel === undefined ? [] : [panel];
      }),
    isOpen: (id: string) => openOrder.includes(id),
    forceOpen: open,
  };
}

function rowElement(menu: FakeMenu, panelId: string, row: FakeRowSpec) {
  const expanded = (): boolean =>
    row.opens !== undefined && menu.isOpen(row.opens);
  return {
    elementId: `${panelId}::${row.label}`,
    accessibleLabel: row.label,
    // Padded on purpose: a row's label is read off its rendered text, so the
    // harness owns the trimming.
    async getText(): Promise<string> {
      return `  ${row.renderedText ?? row.label} `;
    },
    async getComputedLabel(): Promise<string> {
      return row.label;
    },
    async getAttribute(name: string): Promise<string | null> {
      if (name === 'aria-haspopup') {
        return row.opens === undefined ? null : 'menu';
      }
      if (name === 'aria-expanded') {
        if (row.opens === undefined) return null;
        return expanded() ? 'true' : 'false';
      }
      // Floating UI publishes `aria-controls` only while the submenu is open.
      if (name === 'aria-controls') {
        return expanded() ? (row.opens ?? null) : null;
      }
      return null;
    },
  };
}

function panelElement(menu: FakeMenu, spec: FakePanelSpec) {
  return {
    elementId: spec.id,
    async getAttribute(name: string): Promise<string | null> {
      return name === 'id' ? spec.id : null;
    },
    async $$(selector: string) {
      assert.equal(selector, MENU_ROW_SELECTOR);
      return spec.rows.map((row) => rowElement(menu, spec.id, row));
    },
  };
}

function installFakeMenuBrowser(menu: FakeMenu, maxAttempts = 4): void {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === MENU_PANEL_SELECTOR) {
          return menu.openPanels().map((spec) => panelElement(menu, spec));
        }
        if (selector === OPEN_SUBMENU_TRIGGER_SELECTOR) {
          return menu
            .openPanels()
            .flatMap((spec) =>
              spec.rows
                .filter(
                  (row) => row.opens !== undefined && menu.isOpen(row.opens),
                )
                .map((row) => rowElement(menu, spec.id, row)),
            );
        }
        throw new Error(
          `Fake menu browser received an unexpected selector ${JSON.stringify(selector)}`,
        );
      },
      // Faithful to WDIO: the condition is polled, and exhausting the attempts
      // throws the caller's own timeout message.
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { readonly timeoutMsg: string },
      ) {
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error(options.timeoutMsg);
      },
      async execute(
        _script: (element: Element) => string,
        element: { readonly accessibleLabel: string },
      ) {
        return element.accessibleLabel;
      },
    },
    false,
  );
}

function fakeInput(menu: FakeMenu, calls: string[]): ContextMenuInput {
  return {
    async clickControl(element): Promise<void> {
      calls.push(`click:${element.elementId}`);
      menu.activate(element.elementId);
    },
    async rightClickControl(element): Promise<void> {
      calls.push(`rightClick:${element.elementId}`);
      menu.rightClick();
    },
    keyboard: {
      async press(chord: string): Promise<void> {
        calls.push(`press:${chord}`);
        if (chord === 'Escape') menu.escape();
      },
      async pressSequence(): Promise<void> {},
      async type(): Promise<void> {},
    },
  };
}

interface Fixture {
  readonly menu: FakeMenu;
  readonly calls: string[];
  readonly contextMenu: ContextMenuHarness;
}

function fixture(
  specs: readonly FakePanelSpec[] = APPLY_MENU,
  maxAttempts = 4,
): Fixture {
  const menu = fakeMenu(specs);
  const calls: string[] = [];
  installFakeMenuBrowser(menu, maxAttempts);
  return {
    menu,
    calls,
    contextMenu: createContextMenu(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      fakeInput(menu, calls),
    ),
  };
}

test('opening on a control right-clicks it and lists the offer in visual order', async () => {
  const { contextMenu, calls } = fixture();

  await contextMenu.openOn(CHIP);

  assert.deepEqual(await contextMenu.itemLabels(), [
    'Sizing',
    'Spacing',
    'Apply to Stroke width',
    'Edit',
  ]);
  assert.deepEqual(calls, ['rightClick:token-chip']);
});

test('a flat path activates the named row and waits for the menu to close', async () => {
  const { contextMenu, calls, menu } = fixture();
  await contextMenu.openOn(CHIP);

  await contextMenu.select(['Apply to Stroke width']);

  assert.deepEqual(calls, [
    'rightClick:token-chip',
    'click:root-menu::Apply to Stroke width',
  ]);
  assert.deepEqual(menu.openPanels(), []);
});

test('menu lookup ignores an aria-hidden keyboard shortcut in rendered text', async () => {
  const { contextMenu, calls } = fixture([
    {
      id: ROOT_PANEL_ID,
      rows: [
        {
          label: 'Detach instance',
          renderedText: 'Detach instance⌘⌥B',
        },
      ],
    },
  ]);
  await contextMenu.openOn(CHIP);

  assert.deepEqual(await contextMenu.itemLabels(), ['Detach instance']);
  await contextMenu.select(['Detach instance']);

  assert.deepEqual(calls, [
    'rightClick:token-chip',
    'click:root-menu::Detach instance',
  ]);
});

test('a nested path opens each submenu before activating the leaf', async () => {
  const { contextMenu, calls, menu } = fixture();
  await contextMenu.openOn(CHIP);

  await contextMenu.select(['Sizing', 'Apply to Width']);

  assert.deepEqual(calls, [
    'rightClick:token-chip',
    'click:root-menu::Sizing',
    'click:sizing-menu::Apply to Width',
  ]);
  assert.deepEqual(menu.openPanels(), []);
});

test('submenu labels open the named trigger and read that panel alone', async () => {
  const { contextMenu, calls } = fixture();
  await contextMenu.openOn(CHIP);

  assert.deepEqual(await contextMenu.submenuLabels('Sizing'), [
    'Apply to All',
    'Apply to Width',
    'Apply to Height',
  ]);
  // The open submenu does not leak into the root offer, because the root is the
  // one panel no expanded trigger claims through `aria-controls`.
  assert.deepEqual(await contextMenu.itemLabels(), [
    'Sizing',
    'Spacing',
    'Apply to Stroke width',
    'Edit',
  ]);
  assert.deepEqual(calls, ['rightClick:token-chip', 'click:root-menu::Sizing']);
});

test('an already-open submenu is not clicked a second time', async () => {
  const { contextMenu, calls } = fixture();
  await contextMenu.openOn(CHIP);

  await contextMenu.submenuLabels('Sizing');
  await contextMenu.submenuLabels('Sizing');

  assert.deepEqual(calls, ['rightClick:token-chip', 'click:root-menu::Sizing']);
});

test('a missing item reports the offer the menu actually made', async () => {
  const { contextMenu } = fixture();
  await contextMenu.openOn(CHIP);

  await assert.rejects(
    contextMenu.select(['Apply to Widht']),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /context menu item "Apply to Widht"/i);
      assert.match(
        error.message,
        /Context menu offers \["Sizing","Spacing","Apply to Stroke width","Edit"\], not "Apply to Widht"/,
      );
      return true;
    },
  );
});

test('a missing item inside a submenu reports that submenu offer', async () => {
  const { contextMenu } = fixture();
  await contextMenu.openOn(CHIP);

  await assert.rejects(
    contextMenu.select(['Sizing', 'Apply to Gap']),
    /Context menu offers \["Apply to All","Apply to Width","Apply to Height"\], not "Apply to Gap"/,
  );
});

test('a missing submenu trigger reports the offer rather than opening anything', async () => {
  const { contextMenu, calls } = fixture();
  await contextMenu.openOn(CHIP);

  await assert.rejects(
    contextMenu.submenuLabels('Border radius'),
    /Context menu offers \["Sizing","Spacing","Apply to Stroke width","Edit"\], not "Border radius"/,
  );
  assert.deepEqual(calls, ['rightClick:token-chip']);
});

test('a path step that is a leaf is refused as not a submenu trigger', async () => {
  const { contextMenu, calls } = fixture();
  await contextMenu.openOn(CHIP);

  await assert.rejects(
    contextMenu.select(['Edit', 'Apply to Width']),
    /Context menu item "Edit" is not a submenu trigger/,
  );
  assert.deepEqual(calls, ['rightClick:token-chip']);
});

test('dismiss presses Escape once per open level and stops when closed', async () => {
  const { contextMenu, calls, menu } = fixture();
  await contextMenu.openOn(CHIP);
  await contextMenu.submenuLabels('Sizing');
  calls.length = 0;

  await contextMenu.dismiss();

  assert.deepEqual(calls, ['press:Escape', 'press:Escape']);
  assert.deepEqual(menu.openPanels(), []);
});

test('dismiss on a closed menu presses nothing', async () => {
  const { contextMenu, calls } = fixture();

  await contextMenu.dismiss();

  assert.deepEqual(calls, []);
});

test('two unclaimed menus are an ambiguity rather than a guess', async () => {
  const { contextMenu, menu } = fixture([
    ...APPLY_MENU,
    { id: 'other-overlay', rows: [{ label: 'Something else' }] },
  ]);
  await contextMenu.openOn(CHIP);
  menu.forceOpen('other-overlay');

  await assert.rejects(
    contextMenu.itemLabels(),
    /Expected one open context menu, found 2/,
  );
});

test('an unopened menu times out saying no context menu is open', async () => {
  const { contextMenu } = fixture();

  await assert.rejects(
    contextMenu.itemLabels(),
    /Timed out waiting for an open context menu.*No context menu is open/s,
  );
});

test('paths reject an empty path and blank item names before touching the driver', async () => {
  const { contextMenu, calls } = fixture();

  await assert.rejects(contextMenu.select([]), /at least one item/i);
  await assert.rejects(contextMenu.select(['Sizing', '  ']), /item name/i);
  await assert.rejects(contextMenu.submenuLabels('   '), /submenu trigger/i);
  assert.deepEqual(calls, []);
});

test('a profile observing the native tree says so instead of reporting an empty menu', async () => {
  const menu = fakeMenu(APPLY_MENU);
  installFakeMenuBrowser(menu);
  const contextMenu = createContextMenu(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    fakeInput(menu, []),
  );

  await assert.rejects(
    contextMenu.itemLabels(),
    /WAI-ARIA roles, which automation profile "macos-mac2" does not expose/,
  );
});
