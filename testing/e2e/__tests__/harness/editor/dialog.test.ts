import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  isLabelledControlQuery,
  nameFromSelector,
} from '../core/accessibility/_fakeAccessibility.ts';
import { noopInput } from '../core/input/_fakeInput.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { createDialog } from '../../../harness/editor/dialog.ts';
import { createPropertyControl } from '../../../harness/editor/properties.ts';

const DIALOG_SELECTOR = '[role="dialog"]';

interface FakeControlSpec {
  readonly name: string;
  readonly value?: string;
}

interface FakeDialogSpec {
  /** The `aria-labelledby` attribute value — one id, or a space-separated list. */
  readonly labelledBy?: string;
  readonly ariaLabel?: string;
  readonly controls: readonly FakeControlSpec[];
  /** `<fieldset>`s inside the dialog, named by their legend. */
  readonly groups?: readonly FakeGroupSpec[];
}

interface FakeGroupSpec {
  readonly legend: string;
  readonly controls: readonly FakeControlSpec[];
}

interface FakeScreen {
  /** Elements a dialog's `aria-labelledby` can point at. */
  readonly labels: ReadonlyMap<string, string>;
  dialogs: readonly FakeDialogSpec[];
  /** Controls outside every dialog — the inspector's own. */
  readonly outside: readonly FakeControlSpec[];
  /** How many times the document was asked for its open dialogs. */
  dialogQueries: number;
}

// Two controls are two DOM nodes, so they get two element ids — a real driver
// never hands the same reference back for different elements, and the merge
// that de-duplicates a doubly-matched control relies on exactly that.
function controlElement(where: string, control: FakeControlSpec, slot: number) {
  return {
    elementId: `${where}::${control.name}#${slot}`,
    async getValue(): Promise<string> {
      return control.value ?? '';
    },
    // Read only when a name is ambiguous, to keep the interactive matches.
    async getAttribute(): Promise<string | null> {
      return null;
    },
    async getTagName(): Promise<string> {
      return 'input';
    },
  };
}

function ariaName(selector: string): string | null {
  return nameFromSelector(selector);
}

function dialogElement(
  screen: FakeScreen,
  index: number,
  spec: FakeDialogSpec,
) {
  return {
    elementId: `dialog-${index}`,
    async getAttribute(name: string): Promise<string | null> {
      if (name === 'aria-labelledby') return spec.labelledBy ?? null;
      if (name === 'aria-label') return spec.ariaLabel ?? null;
      return null;
    },
    async $$(selector: string) {
      // This screen's fields are named by `aria-label`, not by a wrapping
      // label, so it has nothing to answer the supplementary query with.
      if (isLabelledControlQuery(selector)) return [];
      if (selector === 'fieldset, [role="group"]') {
        return (spec.groups ?? []).map((group, slot) =>
          groupElement(`dialog-${index}`, group, slot),
        );
      }
      const name = ariaName(selector);
      assert.ok(name !== null, `unexpected dialog-scoped selector ${selector}`);
      return [
        ...spec.controls,
        ...(spec.groups ?? []).flatMap((g) => g.controls),
      ]
        .map((control, slot) => ({ control, slot }))
        .filter(({ control }) => control.name === name)
        .map(({ control, slot }) =>
          controlElement(`dialog-${index}`, control, slot),
        );
    },
  };
}

function groupElement(where: string, spec: FakeGroupSpec, slot: number) {
  const id = `${where}::group#${slot}`;
  return {
    elementId: id,
    async getAttribute(): Promise<string | null> {
      return null;
    },
    async getTagName(): Promise<string> {
      return 'fieldset';
    },
    async $$(selector: string) {
      if (isLabelledControlQuery(selector)) return [];
      if (selector === 'legend') {
        return [
          {
            elementId: `${id}::legend`,
            async getProperty(): Promise<string> {
              return ` ${spec.legend} `;
            },
          },
        ];
      }
      const name = ariaName(selector);
      assert.ok(name !== null, `unexpected group-scoped selector ${selector}`);
      return spec.controls
        .map((control, controlSlot) => ({ control, controlSlot }))
        .filter(({ control }) => control.name === name)
        .map(({ control, controlSlot }) =>
          controlElement(id, control, controlSlot),
        );
    },
  };
}

function installFakeScreen(screen: FakeScreen, maxAttempts = 4): void {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === DIALOG_SELECTOR) {
          screen.dialogQueries += 1;
          return screen.dialogs.map((spec, index) =>
            dialogElement(screen, index, spec),
          );
        }
        const labelId = /^\[id="(.*)"\]$/.exec(selector)?.[1];
        if (labelId !== undefined) {
          const text = screen.labels.get(labelId);
          return text === undefined
            ? []
            : [
                {
                  elementId: `label-${labelId}`,
                  async getText(): Promise<string> {
                    return ` ${text} `;
                  },
                },
              ];
        }
        const name = ariaName(selector);
        if (name !== null) {
          // Document-scoped: the inspector's controls AND every dialog's.
          return [
            ...screen.outside
              .map((control, slot) => ({ control, slot }))
              .filter(({ control }) => control.name === name)
              .map(({ control, slot }) =>
                controlElement('document', control, slot),
              ),
            ...screen.dialogs.flatMap((spec, index) =>
              spec.controls
                .map((control, slot) => ({ control, slot }))
                .filter(({ control }) => control.name === name)
                .map(({ control, slot }) =>
                  controlElement(`dialog-${index}`, control, slot),
                ),
            ),
          ];
        }
        throw new Error(
          `Fake screen received an unexpected selector ${JSON.stringify(selector)}`,
        );
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { readonly timeoutMsg: string },
      ) {
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
}

/**
 * The screen the workaround existed for: the inspector is showing the selected
 * node's `Width` while the Token modal asks for its own.
 */
function tokenModalScreen(overrides: Partial<FakeScreen> = {}): FakeScreen {
  return {
    labels: new Map([['title-1', 'Edit Token']]),
    dialogs: [
      {
        labelledBy: 'title-1',
        controls: [
          { name: 'Name', value: 'spacing.base' },
          { name: 'Width', value: '16' },
        ],
      },
    ],
    outside: [{ name: 'Width', value: '240' }],
    dialogQueries: 0,
    ...overrides,
  };
}

function tokenModal(screen: FakeScreen, title = 'Edit Token') {
  return createDialog(WEB_TARGET, WEB_CHROMIUM_PROFILE, noopInput(), title);
}

test('a name the app shows twice at once is ambiguous without a scope', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  await assert.rejects(
    createPropertyControl(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      noopInput(),
      'Width',
    ),
    /Expected one property control "Width", found 2/,
  );
});

test('scoping to the dialog resolves the control the modal owns', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  const width = await tokenModal(screen).property('Width');

  assert.equal(await width.value(), '16');
});

test('the scope is re-resolved per read rather than pinned to one container', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  const width = await tokenModal(screen).property('Width');
  const queriesAfterLookup = screen.dialogQueries;
  await width.value();

  assert.ok(queriesAfterLookup > 0);
  assert.ok(
    screen.dialogQueries > queriesAfterLookup,
    `expected the dialog to be resolved again, saw ${screen.dialogQueries}`,
  );
});

test('a dialog named by aria-label resolves the same way', async () => {
  const screen = tokenModalScreen({
    labels: new Map(),
    dialogs: [
      {
        ariaLabel: 'Token manager',
        controls: [{ name: 'Width', value: '8' }],
      },
    ],
  });
  installFakeScreen(screen);

  const width = await createDialog(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    noopInput(),
    'Token manager',
  ).property('Width');

  assert.equal(await width.value(), '8');
});

test('an aria-labelledby id list is joined in order', async () => {
  const screen = tokenModalScreen({
    labels: new Map([
      ['a', 'Edit'],
      ['b', 'Token'],
    ]),
    dialogs: [{ labelledBy: 'a b', controls: [{ name: 'Width', value: '4' }] }],
  });
  installFakeScreen(screen);

  const width = await tokenModal(screen).property('Width');

  assert.equal(await width.value(), '4');
});

test('an absent dialog reports the dialogs that are actually open', async () => {
  const screen = tokenModalScreen({
    labels: new Map([['title-1', 'New Token']]),
  });
  installFakeScreen(screen);

  await assert.rejects(
    tokenModal(screen).property('Width'),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /an open dialog named "Edit Token"/);
      assert.match(
        error.message,
        /Open dialogs are \["New Token"\], not "Edit Token"/,
      );
      return true;
    },
  );
});

test('two dialogs answering to one name are an ambiguity rather than a guess', async () => {
  const screen = tokenModalScreen({
    labels: new Map([
      ['title-1', 'Edit Token'],
      ['title-2', 'Edit Token'],
    ]),
    dialogs: [
      { labelledBy: 'title-1', controls: [{ name: 'Width', value: '16' }] },
      { labelledBy: 'title-2', controls: [{ name: 'Width', value: '32' }] },
    ],
  });
  installFakeScreen(screen);

  await assert.rejects(
    tokenModal(screen).property('Width'),
    /Expected one open dialog named "Edit Token", found 2/,
  );
});

test('scoping narrows the search without silencing an ambiguity inside it', async () => {
  const screen = tokenModalScreen({
    dialogs: [
      {
        labelledBy: 'title-1',
        controls: [
          { name: 'Width', value: '16' },
          { name: 'Width', value: '24' },
        ],
      },
    ],
  });
  installFakeScreen(screen);

  await assert.rejects(
    tokenModal(screen).property('Width'),
    /Expected one property control "Width", found 2/,
  );
});

test('waitForOpen settles on the named dialog and waitForClosed on its absence', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);
  const modal = tokenModal(screen);

  await modal.waitForOpen();
  screen.dialogs = [];
  await modal.waitForClosed();

  await assert.rejects(
    modal.waitForOpen(),
    /Open dialogs are \[\], not "Edit Token"/,
  );
});

test('waitForClosed times out while the dialog is still up', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  await assert.rejects(
    tokenModal(screen).waitForClosed(),
    /Timed out waiting for the "Edit Token" dialog to close.*last observed: 1/s,
  );
});

test('a blank dialog name is refused before anything is queried', () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  assert.throws(
    () => createDialog(WEB_TARGET, WEB_CHROMIUM_PROFILE, noopInput(), '   '),
    /Dialog accessible name cannot be empty/,
  );
  assert.equal(screen.dialogQueries, 0);
});

test('a profile observing the native tree says so instead of finding no dialog', async () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  await assert.rejects(
    createDialog(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      noopInput(),
      'Edit Token',
    ).property('Width'),
    /WAI-ARIA roles, which automation profile "macos-mac2" does not expose/,
  );
});

test('a group scope picks the value field a same-named type option would shadow', async () => {
  const screen = tokenModalScreen({
    labels: new Map([['title-1', 'New Token']]),
    dialogs: [
      {
        labelledBy: 'title-1',
        controls: [{ name: 'Color' }],
        groups: [
          { legend: 'Value', controls: [{ name: 'Color', value: '#ff0000' }] },
        ],
      },
    ],
  });
  installFakeScreen(screen);
  const modal = tokenModal(screen, 'New Token');

  await assert.rejects(
    modal.property('Color'),
    /Expected one property control "Color", found 2/,
  );
  const color = await modal.group('Value').property('Color');
  assert.equal(await color.value(), '#ff0000');
  await assert.rejects(
    (async () => (await modal.group('Shadow').property('Color')).value())(),
    /has groups \["Value"\], not "Shadow"/,
  );
});

test('a blank group name is refused before anything is queried', () => {
  const screen = tokenModalScreen();
  installFakeScreen(screen);

  assert.throws(
    () => tokenModal(screen).group(' '),
    /Dialog group name cannot be empty/,
  );
});
