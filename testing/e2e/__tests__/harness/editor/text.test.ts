import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { _setGlobal } from '@wdio/globals';

import {
  createTextEditor,
  showAdvancedTextOptions,
} from '../../../harness/editor/text.ts';
import type { BoundsDragOptions } from '../../../harness/core/input/input.ts';
import type { Keyboard } from '../../../harness/core/input/keyboard.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

function recordingKeyboard(): {
  readonly keyboard: Keyboard;
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    keyboard: {
      async press(chord) {
        calls.push(`press:${chord}`);
      },
      async pressSequence(chords, options) {
        calls.push(`sequence:${chords.join('|')}@${options.intervalMs}`);
      },
      async type(text) {
        calls.push(`type:${text}`);
      },
    },
  };
}

function textInput(keyboard: Keyboard) {
  return {
    keyboard,
    async dragBounds() {},
  };
}

test('active text access waits for the real editor before typing', async () => {
  let lookup = 0;
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        lookup += 1;
        return lookup === 1
          ? []
          : [
              {
                elementId: 'text-editor',
                async isFocused() {
                  return true;
                },
              },
            ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { calls, keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.waitForActive();
  await text.type('Hello');

  assert.deepEqual(calls, ['type:Hello']);
  assert.deepEqual(selectors, [
    webNameSelector('Text editor'),
    webNameSelector('Text editor'),
    webNameSelector('Text editor'),
  ]);
});

test('embedded macOS sends typed text to the focused contenteditable element', async () => {
  const added: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            elementId: 'text-editor',
            async isFocused() {
              return true;
            },
            async addValue(value: string) {
              added.push(value);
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
  const { calls, keyboard } = recordingKeyboard();
  const text = createTextEditor(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    textInput(keyboard),
  );

  await text.type('Hello');

  assert.deepEqual(added, ['Hello']);
  assert.deepEqual(calls, []);
});

test('active text access waits for the editor to own keyboard focus', async () => {
  let focusReads = 0;
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            elementId: 'text-editor',
            async isFocused() {
              focusReads += 1;
              return focusReads >= 2;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.waitForActive();

  assert.equal(focusReads, 2);
});

test('inactive text access retries until the editor is absent', async () => {
  let lookups = 0;
  _setGlobal(
    'browser',
    {
      async $$() {
        lookups += 1;
        return lookups === 1 ? [{ elementId: 'text-editor' }] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.waitForInactive();

  assert.equal(lookups, 2);
});

test('inactive text access hard-fails when duplicate editors are present', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [{ elementId: 'text-editor-a' }, { elementId: 'text-editor-b' }];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await assert.rejects(
    text.waitForInactive(),
    /Expected at most one active text editor, found 2/,
  );
});

test('inactive text access retries a retryable lookup error', async () => {
  let lookups = 0;
  _setGlobal(
    'browser',
    {
      async $$() {
        lookups += 1;
        if (lookups === 1) throw new Error('stale element reference');
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.waitForInactive();

  assert.equal(lookups, 2);
});

test('inactive text access propagates a non-retryable lookup error', async () => {
  const failure = new Error('lookup transport failed');
  _setGlobal(
    'browser',
    {
      async $$() {
        throw failure;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await assert.rejects(
    text.waitForInactive(),
    (error: unknown) => error === failure,
  );
});

test('text typing rejects an empty payload before touching the driver', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        throw new Error('driver must not be touched');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await assert.rejects(text.type(''), /non-empty/i);
});

test('text cursor and range operations compile to deterministic keyboard movement', async () => {
  let rangeSelected = false;
  let editingStateReads = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('E2E text editing state')) {
          return [
            {
              async getAttribute(name: string) {
                assert.equal(name, 'value');
                editingStateReads += 1;
                return JSON.stringify({
                  nodeId: 'text-1',
                  cursorPos: rangeSelected ? 1 : 4,
                  selectionStart: rangeSelected ? 1 : null,
                  selectionEnd: rangeSelected ? 4 : null,
                });
              },
            },
          ];
        }
        return [
          {
            elementId: 'text-editor',
            async isFocused() {
              return true;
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
  const { calls, keyboard } = recordingKeyboard();
  const recordSequence = keyboard.pressSequence;
  keyboard.pressSequence = async (chords, options) => {
    await recordSequence(chords, options);
    if (chords.some((chord) => chord.startsWith('Shift+'))) {
      rangeSelected = true;
    }
  };
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.placeCursor(3);
  await text.selectRange(3, 0);
  await text.moveCursor('down', 2);
  await text.selectAll();
  await text.deleteSelection();

  assert.deepEqual(calls, [
    'sequence:Meta+a|ArrowLeft|ArrowRight|ArrowRight|ArrowRight@24',
    'sequence:Meta+a|ArrowLeft|ArrowRight|ArrowRight|ArrowRight@24',
    'sequence:Shift+ArrowLeft|Shift+ArrowLeft|Shift+ArrowLeft@24',
    'sequence:ArrowDown|ArrowDown@24',
    'press:Meta+a',
    'press:Backspace',
  ]);
  assert.equal(editingStateReads, 3);
});

test('text cursor placement waits for the authoritative editing state', async () => {
  let stateReads = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('E2E text editing state')) {
          return [
            {
              async getAttribute(name: string) {
                assert.equal(name, 'value');
                stateReads += 1;
                return JSON.stringify({
                  nodeId: 'text-1',
                  cursorPos: stateReads === 1 ? 3 : 4,
                  selectionStart: null,
                  selectionEnd: null,
                });
              },
            },
          ];
        }
        return [
          {
            elementId: 'text-editor',
            async isFocused() {
              return true;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await text.placeCursor(3);

  assert.equal(stateReads, 2);
});

test("text pointer selection uses the active editor's rendered bounds", async () => {
  let stateReads = 0;
  const element = {
    elementId: 'text-editor',
    async isFocused() {
      return true;
    },
    async execute() {
      return JSON.stringify({ x: 10, y: 20, width: 300, height: 40 });
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('E2E text editing state')) {
          return [
            {
              async getAttribute(name: string) {
                assert.equal(name, 'value');
                stateReads += 1;
                return JSON.stringify({
                  nodeId: 'text-1',
                  cursorPos: 7,
                  selectionStart: stateReads === 1 ? null : 1,
                  selectionEnd: stateReads === 1 ? null : 7,
                });
              },
            },
          ];
        }
        return [element];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const drags: BoundsDragOptions[] = [];
  const text = createTextEditor(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
    keyboard,
    async dragBounds(options) {
      drags.push(options);
    },
  });

  await text.dragSelect({ x: 0.9, y: 0.5 }, { x: 0.1, y: 0.5 });
  await text.waitForRange(0, 6);

  assert.deepEqual(drags, [
    {
      bounds: { x: 10, y: 20, width: 300, height: 40 },
      from: { x: 0.9, y: 0.5 },
      to: { x: 0.1, y: 0.5 },
    },
  ]);
  assert.equal(stateReads, 3);
});

test('text cursor operations reject invalid counts before touching the driver', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        throw new Error('driver must not be touched');
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );

  await assert.rejects(text.placeCursor(-1), /non-negative integer/i);
  await assert.rejects(text.selectRange(0, 1.5), /non-negative integer/i);
  await assert.rejects(text.moveCursor('left', 0), /positive integer/i);
});

test('Mac2 strips exactly one structural trailing newline from active editor values', async () => {
  let value = 'PASTED\n';
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getAttribute(name: string) {
              assert.equal(name, 'value');
              return value;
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
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    textInput(keyboard),
  );

  assert.equal(await text.content(), 'PASTED');
  value = 'PASTED\n\n';
  assert.equal(await text.content(), 'PASTED\n');
});

test('web decoration visibility observes the current frame instead of a replaced element', async () => {
  let executions = 0;
  _setGlobal(
    'browser',
    {
      // A frame replaced the located handle before WDIO's later visibility call.
      $(selector: string) {
        assert.equal(selector, '.crystal-text-selection');
        return {
          async isDisplayed() {
            return false;
          },
        };
      },
      async execute(callback: () => unknown, selector: string) {
        executions += 1;
        return runInNewContext(`(${callback.toString()})(selector)`, {
          selector,
          document: {
            querySelectorAll(current: string) {
              assert.equal(current, '.crystal-text-selection');
              return [
                {
                  checkVisibility(options: unknown) {
                    assert.equal(
                      JSON.stringify(options),
                      JSON.stringify({
                        contentVisibilityAuto: true,
                        opacityProperty: true,
                        visibilityProperty: true,
                      }),
                    );
                    return true;
                  },
                },
              ];
            },
          },
        });
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    textInput(keyboard),
  );
  assert.equal(await text.selectionVisible(), true);
  assert.equal(executions, 1);
});

for (const selector of ['.crystal-caret', '.crystal-text-selection'] as const) {
  test(`${selector} preserves hidden, transparent and absent visibility results`, async () => {
    let current: readonly boolean[] = [];
    _setGlobal(
      'browser',
      {
        $(query: string) {
          assert.equal(query, selector);
          return {
            async isDisplayed() {
              return false;
            },
          };
        },
        async execute(callback: () => unknown, query: string) {
          return runInNewContext(`(${callback.toString()})(selector)`, {
            selector: query,
            document: {
              querySelectorAll(actual: string) {
                assert.equal(actual, selector);
                return current.map((visible) => ({
                  checkVisibility(options: {
                    opacityProperty: boolean;
                    visibilityProperty: boolean;
                  }) {
                    assert.equal(options.opacityProperty, true);
                    assert.equal(options.visibilityProperty, true);
                    return visible;
                  },
                }));
              },
            },
          });
        },
      },
      false,
    );
    const { keyboard } = recordingKeyboard();
    const text = createTextEditor(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      textInput(keyboard),
    );
    const read =
      selector === '.crystal-caret' ? text.caretVisible : text.selectionVisible;
    assert.equal(await read(), false); // No decoration mounted.
    current = [false];
    assert.equal(await read(), false); // Browser rejects opacity/visibility/display.
    current = [false, true];
    assert.equal(await read(), true); // A visible selection band can follow a hidden band.
  });
}

function advancedTextFixture({
  initiallyOpen = false,
  absentPolls = 0,
  duplicate = false,
  permanentAbsent = false,
  pressed = true,
} = {}) {
  let open = initiallyOpen;
  let poll = -1;
  const clicks: string[] = [];
  const reads: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        const show = selector === webNameSelector('Show advanced text options');
        const hide = selector === webNameSelector('Hide advanced text options');
        assert.ok(
          show || hide,
          'must query actual accessible disclosure names',
        );
        if (permanentAbsent || poll < absentPolls) return [];
        if ((show && !open) || (hide && open))
          return duplicate
            ? [{ elementId: 'one' }, { elementId: 'two' }]
            : [{ elementId: 'one' }];
        return [];
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { timeoutMsg: string },
      ) {
        for (poll = 0; poll < 3; poll++) if (await condition()) return true;
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
  return {
    clicks,
    reads,
    harness: {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
      editor: {
        async property(name: string) {
          if (name === 'Show advanced text options' && open)
            throw new Error('Show disclosure is absent while open');
          if (name === 'Hide advanced text options' && !open)
            throw new Error('Hide disclosure is absent while closed');
          return {
            async click() {
              clicks.push(name);
              assert.equal(name, 'Show advanced text options');
              open = true;
            },
            async waitForValue(expected: string) {
              reads.push(expected);
              assert.equal(expected, 'true');
              if (!open || !pressed)
                throw new Error('Hide disclosure must be pressed');
            },
          };
        },
      },
    },
  };
}

for (const initiallyOpen of [false, true]) {
  test(`advanced text options ${initiallyOpen ? 'already open' : 'closed'} preserves open state and verifies pressed value`, async () => {
    const f = advancedTextFixture({ initiallyOpen });
    await showAdvancedTextOptions(f.harness);
    assert.deepEqual(
      f.clicks,
      initiallyOpen ? [] : ['Show advanced text options'],
    );
    assert.deepEqual(f.reads, ['true']);
  });
}

test('advanced text options waits for a materialized disclosure before the single real click', async () => {
  const f = advancedTextFixture({ absentPolls: 1 });
  await showAdvancedTextOptions(f.harness);
  assert.deepEqual(f.clicks, ['Show advanced text options']);
  assert.deepEqual(f.reads, ['true']);
});

for (const kind of ['duplicate', 'absent', 'unpressed'] as const) {
  test(`advanced text options rejects ${kind} UI instead of skipping the action`, async () => {
    const f = advancedTextFixture({
      duplicate: kind === 'duplicate',
      permanentAbsent: kind === 'absent',
      initiallyOpen: kind === 'unpressed',
      pressed: kind !== 'unpressed',
    });
    await assert.rejects(
      showAdvancedTextOptions(f.harness),
      kind === 'duplicate'
        ? /Expected one advanced/
        : kind === 'absent'
          ? /Timed out waiting for advanced/
          : /must be pressed/,
    );
    assert.deepEqual(f.clicks, []);
  });
}
