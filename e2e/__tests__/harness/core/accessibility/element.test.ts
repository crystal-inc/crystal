import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  isCheckboxChecked,
  selectorForAccessibleName,
  selectorForSelectedMarker,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
  type AccessibleNameSearchRoot,
} from "../../../../harness/core/accessibility/element.ts";
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../../../harness/core/runtime/target.ts";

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

test("accessible-name transport is ARIA on web and an escaped title predicate on macOS", () => {
  assert.deepEqual(WDIO_ROOT_TYPE_PROOF, [true, true]);
  assert.equal(
    selectorForAccessibleName(WEB_TARGET, "O'Brien"),
    "aria/O'Brien",
  );
  assert.equal(
    selectorForAccessibleName(
      MACOS_TARGET,
      "Folder \\ O'Brien\nnext\trow\rcarriage\bback\fpage",
    ),
    "-ios predicate string:title == 'Folder \\\\ O\\'Brien\\nnext\\trow\\rcarriage\\bback\\fpage'",
  );
});

test("selection transport uses the standard selected state supported by web and Mac2", () => {
  assert.equal(
    selectorForSelectedMarker(WEB_TARGET),
    '[role="treeitem"][aria-selected="true"]',
  );
  assert.equal(
    selectorForSelectedMarker(MACOS_TARGET),
    "-ios predicate string:selected == 1",
  );
});

test("findAllByAccessibleName returns every match from the supplied scope", async () => {
  const first = Symbol("first");
  const second = Symbol("second");
  const { root, selectors } = createSearchRoot([first, second]);

  assert.deepEqual(
    await findAllByAccessibleName(WEB_TARGET, "Movable rectangle", root),
    [first, second],
  );
  assert.deepEqual(selectors, ["aria/Movable rectangle"]);
});

test("findUniqueByAccessibleName returns the sole scoped match", async () => {
  const only = Symbol("only");
  const { root, selectors } = createSearchRoot([only]);

  assert.equal(
    await findUniqueByAccessibleName(MACOS_TARGET, "O'Brien", root),
    only,
  );
  assert.deepEqual(selectors, ["-ios predicate string:title == 'O\\'Brien'"]);
});

test("a NUL accessible name fails before Mac2 selector construction or query", async () => {
  const name = "Before\0After";
  assert.throws(
    () => selectorForAccessibleName(MACOS_TARGET, name),
    /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
  );

  const { root, selectors } = createSearchRoot([Symbol("unexpected")]);
  await assert.rejects(
    findAllByAccessibleName(MACOS_TARGET, name, root),
    /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
  );
  assert.deepEqual(selectors, []);
});

test("findUniqueByAccessibleName rejects zero and ambiguous names without choosing a fallback", async () => {
  const missing = createSearchRoot<symbol>([]);
  const duplicate = createSearchRoot([Symbol("first"), Symbol("second")]);

  await assert.rejects(
    findUniqueByAccessibleName(WEB_TARGET, "Missing rectangle", missing.root),
    /Expected one accessible name "Missing rectangle", found 0/,
  );
  await assert.rejects(
    findUniqueByAccessibleName(
      WEB_TARGET,
      "Duplicate rectangle",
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
      return "1";
    },
    async getProperty(name: string) {
      reads.push(`property:${name}`);
      return false;
    },
  } as unknown as WebdriverIO.Element;

  assert.equal(await isCheckboxChecked(MACOS_TARGET, element), true);
  assert.equal(await isCheckboxChecked(WEB_TARGET, element), false);
  assert.deepEqual(reads, ["attribute:value", "property:checked"]);
});

test("checkbox state fails closed on an unknown accessibility value", async () => {
  const element = {
    async getAttribute() {
      return "mixed";
    },
    async getProperty() {
      return "mixed";
    },
  } as unknown as WebdriverIO.Element;

  await assert.rejects(
    isCheckboxChecked(MACOS_TARGET, element),
    /must be "0" or "1".*"mixed"/,
  );
  await assert.rejects(
    isCheckboxChecked(WEB_TARGET, element),
    /must be boolean.*"mixed"/,
  );
});

test("accessible-name transport routes to a registered platform strategy", () => {
  // iOS (XCUITest) exposes the accessible name as `name`, not the Mac2 `title`;
  // Android (UiAutomator2) exposes it as the accessibility content-description.
  assert.equal(
    selectorForAccessibleName(IOS_TARGET, "O'Brien"),
    "-ios predicate string:name == 'O\\'Brien'",
  );
  assert.equal(
    selectorForAccessibleName(ANDROID_TARGET, "Movable rectangle"),
    'android=new UiSelector().description("Movable rectangle")',
  );
  assert.equal(
    selectorForAccessibleName(ANDROID_TARGET, 'He said "hi"'),
    'android=new UiSelector().description("He said \\"hi\\"")',
  );
});

test("an unregistered target has no locator strategy and fails loud rather than defaulting to web", async () => {
  const fakeTarget = {
    ...WEB_TARGET,
    id: "windows-desktop",
    os: "windows",
  } as unknown as Readonly<E2ETarget>;

  assert.throws(
    () => selectorForAccessibleName(fakeTarget, "Anything"),
    /No platform adapter registration for target "windows-desktop"/,
  );

  const element = {
    async getAttribute() {
      return "1";
    },
    async getProperty() {
      return true;
    },
  } as unknown as WebdriverIO.Element;
  await assert.rejects(
    isCheckboxChecked(fakeTarget, element),
    /No platform adapter registration for target "windows-desktop"/,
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
    "browser",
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
        throw new Error(options?.timeoutMsg ?? "fake timeout");
      },
    },
    false,
  );
  return { selectors };
}

test("waitForUniqueByAccessibleName retries a zero-match name until it materializes", async () => {
  const only = Symbol("only");
  const recording = installSequencedBrowser([() => [], () => [], () => [only]]);

  assert.equal(
    await waitForUniqueByAccessibleName(WEB_TARGET, "Late control"),
    only,
  );
  // Polled the SAME accessible-name selector each retry.
  assert.deepEqual(recording.selectors, [
    "aria/Late control",
    "aria/Late control",
    "aria/Late control",
  ]);
});

test("waitForUniqueByAccessibleName treats a stale-element lookup error as retryable", async () => {
  const only = Symbol("only");
  installSequencedBrowser([
    () => {
      throw new Error("stale element reference: element is not attached");
    },
    () => [only],
  ]);

  assert.equal(
    await waitForUniqueByAccessibleName(WEB_TARGET, "Flaky control"),
    only,
  );
});

test("waitForUniqueByAccessibleName rejects an ambiguous multi-match name as fatal", async () => {
  installSequencedBrowser([() => [Symbol("first"), Symbol("second")]]);

  await assert.rejects(
    waitForUniqueByAccessibleName(WEB_TARGET, "Ambiguous"),
    /Expected one accessible name "Ambiguous", found 2/,
  );
});

test("waitForAbsentByAccessibleName resolves once the name is gone", async () => {
  const present = Symbol("present");
  installSequencedBrowser([() => [present], () => [present], () => []]);

  assert.equal(
    await waitForAbsentByAccessibleName(WEB_TARGET, "Vanishing"),
    undefined,
  );
});

test("checkbox state routes to the registered accessibility adapter (ios/android best-effort)", async () => {
  const reads: string[] = [];
  const element = {
    async getAttribute(name: string) {
      reads.push(`attribute:${name}`);
      return name === "checked" ? "true" : "1";
    },
    async getProperty(name: string) {
      reads.push(`property:${name}`);
      return true;
    },
  } as unknown as WebdriverIO.Element;

  // iOS mirrors the Mac2/XCTest `value` read; Android reads the `checked` attr.
  assert.equal(await isCheckboxChecked(IOS_TARGET, element), true);
  assert.equal(await isCheckboxChecked(ANDROID_TARGET, element), true);
  assert.deepEqual(reads, ["attribute:value", "attribute:checked"]);
});
