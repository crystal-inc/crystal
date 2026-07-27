import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../harness/core/runtime/automationProfile.ts";
import {
  readSelectedNames,
  waitForSelectedNames,
} from "../../../harness/editor/selection.ts";

interface SelectedElement {
  getAttribute(name: string): Promise<string | null>;
}

function installBrowser(selected: readonly SelectedElement[]): {
  readonly canvasSelectors: string[];
  readonly markerSelectors: string[];
} {
  const canvasSelectors: string[] = [];
  const markerSelectors: string[] = [];
  const canvasRoot = {
    async $$(selector: string): Promise<readonly SelectedElement[]> {
      markerSelectors.push(selector);
      return selected;
    },
  };
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        canvasSelectors.push(selector);
        return [canvasRoot];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  return { canvasSelectors, markerSelectors };
}

function labelled(attribute: string, name: string): SelectedElement {
  return {
    async getAttribute(requested: string) {
      return requested === attribute ? name : null;
    },
  };
}

test("web selection reads aria-selected treeitems and returns sorted aria-labels", async () => {
  const { canvasSelectors, markerSelectors } = installBrowser([
    labelled("aria-label", "Beta"),
    labelled("aria-label", "Alpha"),
  ]);

  assert.deepEqual(await readSelectedNames(WEB_TARGET, WEB_CHROMIUM_PROFILE), [
    "Alpha",
    "Beta",
  ]);
  assert.deepEqual(canvasSelectors, ["aria/Canvas"]);
  assert.deepEqual(markerSelectors, [
    '[role="treeitem"][aria-selected="true"]',
  ]);
});

test("an empty selection resolves to an empty name list", async () => {
  installBrowser([]);
  assert.deepEqual(
    await readSelectedNames(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    [],
  );
});

test("selection wait observes the expected accessible layer after reconciliation", async () => {
  let attempt = 0;
  const canvasRoot = {
    async $$() {
      return attempt === 0 ? [] : [labelled("aria-label", "Rectangle")];
    },
  };
  _setGlobal(
    "browser",
    {
      async $$() {
        return [canvasRoot];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        attempt += 1;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  await waitForSelectedNames(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    ["Rectangle"],
  );
});

test("macOS selection queries the supported AX selected state and reads the title attribute", async () => {
  const { markerSelectors } = installBrowser([labelled("title", "Gamma")]);

  assert.deepEqual(await readSelectedNames(MACOS_TARGET, MACOS_MAC2_PROFILE), [
    "Gamma",
  ]);
  assert.deepEqual(markerSelectors, ["-ios predicate string:selected == 1"]);
});

test("iOS selection queries the XCUITest selected state and reads the accessible name", async () => {
  const { markerSelectors } = installBrowser([labelled("name", "Delta")]);

  assert.deepEqual(await readSelectedNames(IOS_TARGET, IOS_APPIUM_PROFILE), [
    "Delta",
  ]);
  assert.deepEqual(markerSelectors, ["-ios predicate string:selected == 1"]);
});

test("Android selection queries native selected state and reads the accessible name", async () => {
  const { markerSelectors } = installBrowser([
    labelled("content-desc", "Epsilon"),
  ]);

  assert.deepEqual(
    await readSelectedNames(ANDROID_TARGET, ANDROID_APPIUM_PROFILE),
    ["Epsilon"],
  );
  assert.deepEqual(markerSelectors, [
    "android=new UiSelector().selected(true)",
  ]);
});

test("a selected node missing its accessible name fails loudly", async () => {
  installBrowser([labelled("data-node-id", "rect-1")]);
  await assert.rejects(
    readSelectedNames(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    /selected scene node is missing its accessible name/,
  );
});
