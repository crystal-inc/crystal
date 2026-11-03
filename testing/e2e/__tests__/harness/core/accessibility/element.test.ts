import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  isCheckboxChecked,
  readElementEnabled,
  selectorForAccessibleName,
  selectorForSelectedMarker,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
  type AccessibleNameSearchRoot,
} from '../../../../harness/core/accessibility/element.ts';
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from '../../../../harness/core/runtime/target.ts';
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';

type AssertTrue<Value extends true> = Value;
type BrowserImplementsSearchRoot = AssertTrue<
  WebdriverIO.Browser extends AccessibleNameSearchRoot<WebdriverIO.Element>
    ? true
    : false
>;
type ElementImplementsSearchRoot = AssertTrue<
  WebdriverIO.Element extends AccessibleNameSearchRoot<WebdriverIO.Element>
    ? true
    : false
>;

const WDIO_ROOT_TYPE_PROOF: readonly [
  BrowserImplementsSearchRoot,
  ElementImplementsSearchRoot,
] = [true, true];

function createSearchRoot<Element>(matches: readonly Element[]): {
  readonly root: AccessibleNameSearchRoot<Element>;
  readonly selectors: string[];
} {
  const selectors: string[] = [];

  return {
    selectors,
    root: {
      async $$(selector: string): Promise<readonly Element[]> {
        selectors.push(selector);
        return matches;
      },
    },
  };
}

test('accessible-name transport is ARIA on web and an escaped title predicate on macOS', () => {
  assert.deepEqual(WDIO_ROOT_TYPE_PROOF, [true, true]);
  const web = selectorForAccessibleName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    "O'Brien",
  );
  // Every WAI-ARIA naming route WDIO's own `aria/` expansion asks about, asked
  // here instead. An apostrophe is ordinary, because the literal is
  // double-quoted.
  for (const clause of [
    './/*[@aria-labelledby][@aria-labelledby=(//*[normalize-space(text()) = "O\'Brien"]/@id)]',
    './/*[@aria-describedby][@aria-describedby=(//*[normalize-space(text()) = "O\'Brien"]/@id)]',
    './/*[@aria-label = "O\'Brien"]',
    './/input[@id = (//label[normalize-space() = "O\'Brien"]/@for)]',
    './/textarea[@id = (//label[normalize-space() = "O\'Brien"]/@for)]',
    './/input[ancestor::label[normalize-space(text()) = "O\'Brien"]]',
    './/textarea[ancestor::label[normalize-space(text()) = "O\'Brien"]]',
    './/input[@placeholder="O\'Brien"]',
    './/textarea[@placeholder="O\'Brien"]',
    './/input[@aria-placeholder="O\'Brien"]',
    './/textarea[@aria-placeholder="O\'Brien"]',
    './/*[not(self::label)][@title="O\'Brien"]',
    './/img[@alt="O\'Brien"]',
    './/*[not(self::label)][normalize-space(text()) = "O\'Brien"]',
  ]) {
    assert.ok(web.includes(clause), clause);
  }
  assert.equal(
    selectorForAccessibleName(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      "Folder \\ O'Brien\nnext\trow\rcarriage\bback\fpage",
    ),
    "-ios predicate string:title == 'Folder \\\\ O\\'Brien\\nnext\\trow\\rcarriage\\bback\\fpage'",
  );
});

/**
 * The clause this pins is the one that killed a spec file. WDIO's `aria/`
 * expansion asks the aria-labelledby question as
 * `.//*[@aria-labelledby=(//*[normalize-space(text()) = "X"]/@id)]`, which walks
 * every element in the document and re-runs a whole-document scan inside the
 * predicate for each one — 444ms a lookup on this editor's DOM, and eventually
 * one such command the driver never answered at all, taking the BiDi session
 * with it. Testing for the attribute FIRST cannot change the answer (an empty
 * node-set compares false to anything), and it is the difference between
 * thousands of candidates and the one element that carries the attribute.
 */
test('the aria-labelledby and aria-describedby clauses filter by the attribute before comparing', () => {
  const web = selectorForAccessibleName(WEB_TARGET, WEB_CHROMIUM_PROFILE, 'X');

  for (const relation of ['aria-labelledby', 'aria-describedby']) {
    assert.ok(
      web.includes(
        `.//*[@${relation}][@${relation}=(//*[normalize-space(text()) = "X"]/@id)]`,
      ),
      relation,
    );
    // …and never the unguarded form, whichever order the clauses are written in.
    assert.ok(
      !web.includes(
        `.//*[@${relation}=(//*[normalize-space(text()) = "X"]/@id)]`,
      ),
      relation,
    );
  }
});

test('a web name carrying the quote its XPath is written with is refused, not mangled', () => {
  // `aria/` interpolated the name raw, so `Say "hi"` silently became a selector
  // that meant something else. Every clause is now quoted through one guard.
  assert.throws(
    () =>
      selectorForAccessibleName(WEB_TARGET, WEB_CHROMIUM_PROFILE, 'Say "hi"'),
    /double quote/i,
  );
});

test('selection transport uses the standard selected state supported by web and Mac2', () => {
  assert.equal(
    selectorForSelectedMarker(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    '[role="treeitem"][aria-selected="true"]',
  );
  assert.equal(
    selectorForSelectedMarker(MACOS_TARGET, MACOS_MAC2_PROFILE),
    '-ios predicate string:selected == 1',
  );
});

test('findAllByAccessibleName returns every match from the supplied scope', async () => {
  const first = Symbol('first');
  const second = Symbol('second');
  const { root, selectors } = createSearchRoot([first, second]);

  assert.deepEqual(
    await findAllByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Movable rectangle',
      root,
    ),
    [first, second],
  );
  assert.deepEqual(selectors, [
    selectorForAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Movable rectangle',
    ),
  ]);
});

test('findUniqueByAccessibleName returns the sole scoped match', async () => {
  const only = Symbol('only');
  const { root, selectors } = createSearchRoot([only]);

  assert.equal(
    await findUniqueByAccessibleName(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      "O'Brien",
      root,
    ),
    only,
  );
  assert.deepEqual(selectors, ["-ios predicate string:title == 'O\\'Brien'"]);
});

test('a NUL accessible name fails before Mac2 selector construction or query', async () => {
  const name = 'Before\0After';
  assert.throws(
    () => selectorForAccessibleName(MACOS_TARGET, MACOS_MAC2_PROFILE, name),
    /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
  );

  const { root, selectors } = createSearchRoot([Symbol('unexpected')]);
  await assert.rejects(
    findAllByAccessibleName(MACOS_TARGET, MACOS_MAC2_PROFILE, name, root),
    /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
  );
  assert.deepEqual(selectors, []);
});

test('findUniqueByAccessibleName rejects zero and ambiguous names without choosing a fallback', async () => {
  const missing = createSearchRoot<symbol>([]);
  const duplicate = createSearchRoot([Symbol('first'), Symbol('second')]);

  await assert.rejects(
    findUniqueByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Missing rectangle',
      missing.root,
    ),
    /Expected one accessible name "Missing rectangle", found 0/,
  );
  await assert.rejects(
    findUniqueByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Duplicate rectangle',
      duplicate.root,
    ),
    /Expected one accessible name "Duplicate rectangle", found 2/,
  );
});

test("checkbox state uses the platform's observable accessibility attribute", async () => {
  const reads: string[] = [];
  const element = {
    async getAttribute(name: string) {
      reads.push(`attribute:${name}`);
      return '1';
    },
    async getProperty(name: string) {
      reads.push(`property:${name}`);
      return false;
    },
  } as unknown as WebdriverIO.Element;

  assert.equal(
    await isCheckboxChecked(MACOS_TARGET, MACOS_MAC2_PROFILE, element),
    true,
  );
  assert.equal(
    await isCheckboxChecked(WEB_TARGET, WEB_CHROMIUM_PROFILE, element),
    false,
  );
  assert.deepEqual(reads, ['attribute:value', 'property:checked']);
});

test('checkbox state fails closed on an unknown accessibility value', async () => {
  const element = {
    async getAttribute() {
      return 'mixed';
    },
    async getProperty() {
      return 'mixed';
    },
  } as unknown as WebdriverIO.Element;

  await assert.rejects(
    isCheckboxChecked(MACOS_TARGET, MACOS_MAC2_PROFILE, element),
    /must be "0" or "1".*"mixed"/,
  );
  await assert.rejects(
    isCheckboxChecked(WEB_TARGET, WEB_CHROMIUM_PROFILE, element),
    /must be boolean.*"mixed"/,
  );
});

test('enabled state uses inherited DOM semantics on web and native accessibility elsewhere', async () => {
  const calls: string[] = [];
  const element = {
    async isEnabled() {
      calls.push('native');
      return true;
    },
  } as unknown as WebdriverIO.Element;

  _setGlobal(
    'browser',
    {
      async execute(_script: unknown, received: WebdriverIO.Element) {
        assert.equal(received, element);
        calls.push('dom');
        return true;
      },
    },
    false,
  );

  assert.equal(
    await readElementEnabled(WEB_TARGET, WEB_CHROMIUM_PROFILE, element),
    false,
  );
  assert.equal(
    await readElementEnabled(MACOS_TARGET, MACOS_MAC2_PROFILE, element),
    true,
  );
  assert.deepEqual(calls, ['dom', 'native']);
});

test('accessible-name transport routes to a registered platform strategy', () => {
  // iOS (XCUITest) exposes the accessible name as `name`, not the Mac2 `title`;
  // Android (UiAutomator2) exposes it as the accessibility content-description.
  assert.equal(
    selectorForAccessibleName(IOS_TARGET, IOS_APPIUM_PROFILE, "O'Brien"),
    "-ios predicate string:name == 'O\\'Brien'",
  );
  assert.equal(
    selectorForAccessibleName(
      ANDROID_TARGET,
      ANDROID_APPIUM_PROFILE,
      'Movable rectangle',
    ),
    'android=new UiSelector().description("Movable rectangle")',
  );
  assert.equal(
    selectorForAccessibleName(
      ANDROID_TARGET,
      ANDROID_APPIUM_PROFILE,
      'He said "hi"',
    ),
    'android=new UiSelector().description("He said \\"hi\\"")',
  );
});

test('an unregistered target has no locator strategy and fails loud rather than defaulting to web', async () => {
  const fakeTarget = {
    ...WEB_TARGET,
    id: 'windows-desktop',
    os: 'windows',
  } as unknown as Readonly<E2ETarget>;

  assert.throws(
    () =>
      selectorForAccessibleName(fakeTarget, WEB_CHROMIUM_PROFILE, 'Anything'),
    /web-chromium.*web-chromium-wasm.*windows-desktop/,
  );

  const element = {
    async getAttribute() {
      return '1';
    },
    async getProperty() {
      return true;
    },
  } as unknown as WebdriverIO.Element;
  await assert.rejects(
    isCheckboxChecked(fakeTarget, WEB_CHROMIUM_PROFILE, element),
    /web-chromium.*web-chromium-wasm.*windows-desktop/,
  );
});

/**
 * A `browser` whose `$$` replays a scripted sequence of match batches (or a
 * thrown lookup error) — one step per poll — and whose `waitUntil` re-runs the
 * predicate until it holds. Exercises the accessible-name WAIT helpers against
 * their own module-global `browser` transport.
 */
function installSequencedBrowser(steps: readonly (() => readonly symbol[])[]): {
  readonly selectors: string[];
} {
  let index = 0;
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        const step = steps[Math.min(index, steps.length - 1)];
        index += 1;
        return step === undefined ? [] : step();
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options?: { readonly timeoutMsg?: string },
      ) {
        for (let attempt = 0; attempt < 25; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error(options?.timeoutMsg ?? 'fake timeout');
      },
    },
    false,
  );
  return { selectors };
}

test('waitForUniqueByAccessibleName retries a zero-match name until it materializes', async () => {
  const only = Symbol('only');
  const recording = installSequencedBrowser([() => [], () => [], () => [only]]);

  assert.equal(
    await waitForUniqueByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Late control',
    ),
    only,
  );
  // Polled the SAME accessible-name selector each retry.
  const polled = selectorForAccessibleName(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    'Late control',
  );
  assert.deepEqual(recording.selectors, [polled, polled, polled]);
});

test('waitForUniqueByAccessibleName treats a stale-element lookup error as retryable', async () => {
  const only = Symbol('only');
  installSequencedBrowser([
    () => {
      throw new Error('stale element reference: element is not attached');
    },
    () => [only],
  ]);

  assert.equal(
    await waitForUniqueByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Flaky control',
    ),
    only,
  );
});

test('waitForUniqueByAccessibleName rejects an ambiguous multi-match name as fatal', async () => {
  installSequencedBrowser([() => [Symbol('first'), Symbol('second')]]);

  await assert.rejects(
    waitForUniqueByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Ambiguous',
    ),
    /Expected one accessible name "Ambiguous", found 2/,
  );
});

test('waitForAbsentByAccessibleName resolves once the name is gone', async () => {
  const present = Symbol('present');
  installSequencedBrowser([() => [present], () => [present], () => []]);

  assert.equal(
    await waitForAbsentByAccessibleName(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      'Vanishing',
    ),
    undefined,
  );
});

test('checkbox state routes to the registered accessibility adapter (ios/android best-effort)', async () => {
  const reads: string[] = [];
  const element = {
    async getAttribute(name: string) {
      reads.push(`attribute:${name}`);
      return name === 'checked' ? 'true' : '1';
    },
    async getProperty(name: string) {
      reads.push(`property:${name}`);
      return true;
    },
  } as unknown as WebdriverIO.Element;

  // iOS mirrors the Mac2/XCTest `value` read; Android reads the `checked` attr.
  assert.equal(
    await isCheckboxChecked(IOS_TARGET, IOS_APPIUM_PROFILE, element),
    true,
  );
  assert.equal(
    await isCheckboxChecked(ANDROID_TARGET, ANDROID_APPIUM_PROFILE, element),
    true,
  );
  assert.deepEqual(reads, ['attribute:value', 'attribute:checked']);
});

test('a Mac2 action-role query selects the actual button beside a same-named form', async () => {
  const form = { getTagName: async () => '', getAttribute: async () => '3' };
  const button = { getTagName: async () => '', getAttribute: async () => '9' };
  _setGlobal(
    'browser',
    {
      $$: () => ({ getElements: async () => [form, button] }),
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), true);
      },
    },
    false,
  );
  assert.equal(
    await waitForUniqueByAccessibleName(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      'Sign in',
      { roles: ['button'] },
    ),
    button,
  );
});
