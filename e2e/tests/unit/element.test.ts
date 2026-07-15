import assert from "node:assert/strict";
import test from "node:test";

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  selectorForAccessibleName,
  type AccessibleNameSearchRoot,
} from "../../harness/core/element.js";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/target.js";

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

function withTargetEnv<T>(
  value: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  const previous = process.env.GLAZE_E2E_TARGET;

  if (value === undefined) {
    delete process.env.GLAZE_E2E_TARGET;
  } else {
    process.env.GLAZE_E2E_TARGET = value;
  }

  return run().finally(() => {
    if (previous === undefined) {
      delete process.env.GLAZE_E2E_TARGET;
    } else {
      process.env.GLAZE_E2E_TARGET = previous;
    }
  });
}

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

test("accessible-name transport is ARIA on web and an escaped label predicate on macOS", () => {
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
    "-ios predicate string:label == 'Folder \\\\ O\\'Brien\\nnext\\trow\\rcarriage\\bback\\fpage'",
  );
});

test("findAllByAccessibleName returns every match from the supplied scope", async () => {
  await withTargetEnv(WEB_TARGET.id, async () => {
    const first = Symbol("first");
    const second = Symbol("second");
    const { root, selectors } = createSearchRoot([first, second]);

    assert.deepEqual(await findAllByAccessibleName("Movable rectangle", root), [
      first,
      second,
    ]);
    assert.deepEqual(selectors, ["aria/Movable rectangle"]);
  });
});

test("findUniqueByAccessibleName returns the sole scoped match", async () => {
  await withTargetEnv(MACOS_TARGET.id, async () => {
    const only = Symbol("only");
    const { root, selectors } = createSearchRoot([only]);

    assert.equal(await findUniqueByAccessibleName("O'Brien", root), only);
    assert.deepEqual(selectors, ["-ios predicate string:label == 'O\\'Brien'"]);
  });
});

test("a NUL accessible name fails before Mac2 selector construction or query", async () => {
  const name = "Before\0After";
  assert.throws(
    () => selectorForAccessibleName(MACOS_TARGET, name),
    /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
  );

  await withTargetEnv(MACOS_TARGET.id, async () => {
    const { root, selectors } = createSearchRoot([Symbol("unexpected")]);
    await assert.rejects(
      findAllByAccessibleName(name, root),
      /Mac2 accessible names cannot contain NUL \(U\+0000\)/,
    );
    assert.deepEqual(selectors, []);
  });
});

test("findUniqueByAccessibleName rejects zero and ambiguous names without choosing a fallback", async () => {
  await withTargetEnv(WEB_TARGET.id, async () => {
    const missing = createSearchRoot<symbol>([]);
    const duplicate = createSearchRoot([Symbol("first"), Symbol("second")]);

    await assert.rejects(
      findUniqueByAccessibleName("Missing rectangle", missing.root),
      /Expected one accessible name "Missing rectangle", found 0/,
    );
    await assert.rejects(
      findUniqueByAccessibleName("Duplicate rectangle", duplicate.root),
      /Expected one accessible name "Duplicate rectangle", found 2/,
    );
  });
});

test("resolver fails on missing target before querying the accessibility tree", async () => {
  await withTargetEnv(undefined, async () => {
    const { root, selectors } = createSearchRoot([Symbol("unexpected")]);

    await assert.rejects(
      findAllByAccessibleName("Movable rectangle", root),
      /GLAZE_E2E_TARGET must be one of/,
    );
    assert.deepEqual(selectors, []);
  });
});
