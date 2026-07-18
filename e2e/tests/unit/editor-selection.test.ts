import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../harness/core/target.js";
import { readSelectedNames } from "../../harness/editor/selection.js";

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

test("web selection reads aria-description markers and returns sorted aria-labels", async () => {
  const { canvasSelectors, markerSelectors } = installBrowser([
    labelled("aria-label", "Beta"),
    labelled("aria-label", "Alpha"),
  ]);

  assert.deepEqual(await readSelectedNames(WEB_TARGET), ["Alpha", "Beta"]);
  assert.deepEqual(canvasSelectors, ["aria/Canvas"]);
  assert.deepEqual(markerSelectors, ['[aria-description*="Selected"]']);
});

test("an empty selection resolves to an empty name list", async () => {
  installBrowser([]);
  assert.deepEqual(await readSelectedNames(WEB_TARGET), []);
});

test("macOS selection queries the AX help predicate and reads the title attribute", async () => {
  const { markerSelectors } = installBrowser([labelled("title", "Gamma")]);

  assert.deepEqual(await readSelectedNames(MACOS_TARGET), ["Gamma"]);
  assert.deepEqual(markerSelectors, [
    "-ios predicate string:help CONTAINS 'Selected'",
  ]);
});

test("iOS selection queries the XCUITest value and reads the accessible name", async () => {
  const { markerSelectors } = installBrowser([labelled("name", "Delta")]);

  assert.deepEqual(await readSelectedNames(IOS_TARGET), ["Delta"]);
  assert.deepEqual(markerSelectors, [
    "-ios predicate string:value CONTAINS 'Selected'",
  ]);
});

test("Android selection queries content description and reads it as the accessible name", async () => {
  const { markerSelectors } = installBrowser([
    labelled("content-desc", "Epsilon"),
  ]);

  assert.deepEqual(await readSelectedNames(ANDROID_TARGET), ["Epsilon"]);
  assert.deepEqual(markerSelectors, [
    'android=new UiSelector().descriptionContains("Selected")',
  ]);
});

test("a selected node missing its accessible name fails loudly", async () => {
  installBrowser([labelled("data-node-id", "rect-1")]);
  await assert.rejects(
    readSelectedNames(WEB_TARGET),
    /selected scene node is missing its accessible name/,
  );
});
