import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { noopInput } from '../core/input/_fakeInput.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { selectorForWrappingLabelName } from '../../../harness/core/accessibility/element.ts';
import { createPropertyControl } from '../../../harness/editor/properties.ts';

/**
 * A control named by the `<label>` that wraps it.
 *
 * `<label><span>Value</span><input/></label>` is what the product writes and
 * what `testing-conventions.md` prescribes. WDIO's `aria/` cannot see it — its
 * wrapping-label clause reads the label's DIRECT text nodes — so `aria/Value`
 * answers with the SPAN, and a caller that then waits for the span to take
 * keyboard focus waits forever.
 *
 * The fake below models exactly that: the name query returns the span, the
 * supplementary XPath returns the control.
 */
interface WrappedField {
  readonly label: string;
  /** `input` unless the field renders a native chooser. */
  readonly control?: 'input' | 'select';
  readonly value?: string;
}

function element(id: string, tag: string, value: string) {
  return {
    elementId: id,
    async getValue(): Promise<string> {
      return value;
    },
    async getAttribute(): Promise<string | null> {
      return null;
    },
    async getTagName(): Promise<string> {
      return tag;
    },
  };
}

/** Every selector the harness may issue, answered the way a real DOM would. */
function installWrappedFields(fields: readonly WrappedField[]): string[] {
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        // `aria/X` falls through its union to the text-content clause and
        // answers with the label's own text element.
        if (selector.startsWith('aria/')) {
          const label = selector.slice('aria/'.length);
          return fields
            .filter((field) => field.label === label)
            .map((field) => element(`span::${field.label}`, 'span', ''));
        }
        // The supplement selects the labelled form control itself.
        if (selector.startsWith('.//')) {
          return fields
            .filter((field) => selector.includes(`"${field.label}"`))
            .map((field) =>
              element(
                `control::${field.label}`,
                field.control ?? 'input',
                field.value ?? '',
              ),
            );
        }
        throw new Error(`unexpected selector ${JSON.stringify(selector)}`);
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  return selectors;
}

async function webProperty(name: string) {
  return createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    noopInput(),
    name,
  );
}

// The four fields the Tokens specs were blocked on, plus the shapes they take.
for (const field of [
  { label: 'Value', value: '16' },
  { label: 'Amount', value: '0.5' },
  { label: 'Theme Group', value: 'Color' },
  { label: 'Theme name', value: 'Light' },
] satisfies readonly WrappedField[]) {
  test(`${field.label} resolves to the control its wrapping label names`, async () => {
    installWrappedFields([field]);

    const control = await webProperty(field.label);

    assert.equal(await control.value(), field.value);
  });
}

test('the label text element is discarded in favour of what a user can type into', async () => {
  const selectors = installWrappedFields([{ label: 'Value', value: '16' }]);

  await webProperty('Value');

  // Both questions are asked, the platform's own first.
  assert.deepEqual(selectors.filter((selector) => selector.startsWith('aria/')), [
    'aria/Value',
  ]);
  assert.equal(
    selectors.some((selector) => selector.startsWith('.//')),
    true,
  );
});

test('a label wrapping a native select resolves to the select', async () => {
  installWrappedFields([
    { label: 'Value', control: 'select', value: 'uppercase' },
  ]);

  const control = await webProperty('Value');

  assert.equal(await control.value(), 'uppercase');
});

test('a control both clauses reach is still one control', async () => {
  // A label with direct text AND a span: `aria/` finds the control through its
  // own clause, the supplement finds it again. One element, one id, one match.
  _setGlobal(
    'browser',
    {
      async $$() {
        return [element('control::Amount', 'input', '4')];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const control = await webProperty('Amount');

  assert.equal(await control.value(), '4');
});

test('the supplement covers input, select and textarea, and both label shapes', () => {
  const selector = selectorForWrappingLabelName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    'Theme Group',
  );

  assert.ok(selector !== null);
  for (const control of ['input', 'select', 'textarea']) {
    // The label's WHOLE text — a name split across several elements.
    assert.ok(
      selector.includes(
        `.//${control}[ancestor::label[normalize-space(.) = "Theme Group"]]`,
      ),
      control,
    );
    // Some element inside the label carries the name — a label wrapping a
    // native select, whose option text would spoil the whole-text comparison.
    assert.ok(
      selector.includes(
        `.//${control}[ancestor::label[.//*[normalize-space(text()) = "Theme Group"]]]`,
      ),
      control,
    );
  }
});

test('a native accessibility tree needs no supplement', () => {
  assert.equal(
    selectorForWrappingLabelName(MACOS_TARGET, MACOS_MAC2_PROFILE, 'Value'),
    null,
  );
});

test('a name carrying the quote the XPath is written with is refused, not mangled', () => {
  assert.throws(
    () =>
      selectorForWrappingLabelName(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        'Say "hello"',
      ),
    /double quote/i,
  );
});

test('an apostrophe is ordinary, because the literal is double-quoted', () => {
  const selector = selectorForWrappingLabelName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    "O'Brien",
  );

  assert.ok(selector?.includes(`normalize-space(.) = "O'Brien"`));
});
