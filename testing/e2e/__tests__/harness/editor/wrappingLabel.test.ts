import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal, browser } from '@wdio/globals';

import {
  isAccessibleNameQuery,
  nameFromSelector,
  webNameSelector,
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
import {
  findAllFormControlsByAccessibleName,
  selectorForLabelledControlName,
} from '../../../harness/core/accessibility/element.ts';
import { createPropertyControl } from '../../../harness/editor/properties.ts';

/**
 * A control named by the `<label>` that wraps it.
 *
 * `<label><span>Value</span><input/></label>` is what the product writes and
 * what `testing-conventions.md` prescribes. The name query cannot see it — its
 * wrapping-label clause reads the label's DIRECT text nodes — so asking for
 * `Value` answers with the SPAN, and a caller that then waits for the span to
 * take keyboard focus waits forever.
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
        // The name query falls through its union to the text-content clause and
        // answers with the label's own text element.
        const label = nameFromSelector(selector);
        if (label !== null) {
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
  assert.deepEqual(selectors.filter(isAccessibleNameQuery), [
    webNameSelector('Value'),
  ]);
  assert.equal(
    selectors.some((selector) => !isAccessibleNameQuery(selector)),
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
  // A label with direct text AND a span: the name query finds the control
  // through its own clause, the supplement finds it again. One element, one id,
  // one match.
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

test('the supplement covers input, select and textarea, and every label shape', () => {
  const selector = selectorForLabelledControlName(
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
    // The ASSOCIATED form. `aria/` names `input` and `textarea` this way and
    // stops, so a `<select>` under `<label for>` — what the Token modal's
    // composite fields are — is reachable by no clause of its own.
    assert.ok(
      selector.includes(
        `.//${control}[@id = (//label[normalize-space(.) = "Theme Group"]/@for)]`,
      ),
      control,
    );
  }
});

test('a native accessibility tree needs no supplement', () => {
  assert.equal(
    selectorForLabelledControlName(MACOS_TARGET, MACOS_MAC2_PROFILE, 'Value'),
    null,
  );
});

test('a name carrying the quote the XPath is written with is refused, not mangled', () => {
  assert.throws(
    () =>
      selectorForLabelledControlName(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        'Say "hello"',
      ),
    /double quote/i,
  );
});

test('an apostrophe is ordinary, because the literal is double-quoted', () => {
  const selector = selectorForLabelledControlName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    "O'Brien",
  );

  assert.ok(selector?.includes(`normalize-space(.) = "O'Brien"`));
});

// ── The element itself, for a caller that needs more than a value ────────────

/**
 * `findAllFormControlsByAccessibleName` exists because the property lookup is
 * not the only caller. The Tokens kit needs the ELEMENT — an enumerated field is
 * chosen through it — and re-deriving "which selectors find a control" beside
 * the specs is exactly the test mechanics that belong in the harness. A live run
 * caught that: the kit asked the platform's name query alone and `Value` was
 * invisible to it, one lookup over from the fix.
 */
function installMixedNames(): void {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        const label = nameFromSelector(selector);
        if (label !== null) {
          // A wrapping label answers with its text element; an `aria-label`led
          // button answers with itself; a plain `for`/`id` input likewise.
          if (label === 'Value') return [element('span::Value', 'span', '')];
          if (label === 'Close')
            return [element('button::Close', 'button', '')];
          if (label === 'Name')
            return [element('input::Name', 'input', 'brand')];
          if (label === 'Twin') {
            return [element('input::Twin#0', 'input', 'a')];
          }
          return [];
        }
        if (selector.startsWith('.//')) {
          if (selector.includes('"Value"')) {
            return [element('input::Value', 'input', '16')];
          }
          if (selector.includes('"Name"')) {
            // The same node the name query already found.
            return [element('input::Name', 'input', 'brand')];
          }
          if (selector.includes('"Twin"')) {
            return [element('input::Twin#1', 'input', 'b')];
          }
          return [];
        }
        throw new Error(`unexpected selector ${JSON.stringify(selector)}`);
      },
    },
    false,
  );
}

async function webFormControls(name: string) {
  return findAllFormControlsByAccessibleName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    name,
    browser,
  );
}

test('form-control lookup finds the control a wrapping label names', async () => {
  installMixedNames();

  const controls = await webFormControls('Value');

  assert.equal(controls.length, 1);
  assert.equal(controls[0]?.elementId, 'input::Value');
});

test('form-control lookup drops a button, which is named but is not one', async () => {
  installMixedNames();

  assert.deepEqual(await webFormControls('Close'), []);
});

test('a control both queries reach is returned once', async () => {
  installMixedNames();

  const controls = await webFormControls('Name');

  assert.equal(controls.length, 1);
  assert.equal(controls[0]?.elementId, 'input::Name');
});

test('two controls of one name are both returned, for the caller to refuse', async () => {
  installMixedNames();

  const controls = await webFormControls('Twin');

  assert.deepEqual(
    controls.map((control) => control.elementId),
    ['input::Twin#0', 'input::Twin#1'],
  );
});

test('a native profile asks one query and still keeps only form controls', async () => {
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        return [element('native::Value', 'input', '16')];
      },
    },
    false,
  );

  const controls = await findAllFormControlsByAccessibleName(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    'Value',
    browser,
  );

  assert.equal(controls.length, 1);
  assert.deepEqual(selectors, ["-ios predicate string:title == 'Value'"]);
});
