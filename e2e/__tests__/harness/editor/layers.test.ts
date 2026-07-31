import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { noopInput } from "../core/input/_fakeInput.ts";
import { MACOS_MAC2_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../../harness/core/runtime/target.ts";
import { createLayerActions } from "../../../harness/editor/layers.ts";

interface FakeLayer {
  readonly name: string;
  readonly y: number;
  selected: boolean;
}

function layerElement(layer: FakeLayer): WebdriverIO.Element {
  return {
    async getAttribute(name: string) {
      assert.equal(name, "selected");
      return String(layer.selected);
    },
    async getLocation(axis?: "x" | "y") {
      if (axis === "y") return layer.y;
      if (axis === "x") return 0;
      return { x: 0, y: layer.y };
    },
  } as WebdriverIO.Element;
}

test("Mac2 resolves a duplicate child name relative to its preceding layer path", async () => {
  const parent: FakeLayer = {
    name: "Instance",
    y: 200,
    selected: false,
  };
  const sourceChild: FakeLayer = {
    name: "Repeated text",
    y: 80,
    selected: false,
  };
  const instanceChild: FakeLayer = {
    name: "Repeated text",
    y: 228,
    selected: false,
  };
  const elements = new Map<FakeLayer, WebdriverIO.Element>([
    [parent, layerElement(parent)],
    [sourceChild, layerElement(sourceChild)],
    [instanceChild, layerElement(instanceChild)],
  ]);
  const byName = new Map<string, readonly FakeLayer[]>([
    [parent.name, [parent]],
    [sourceChild.name, [sourceChild, instanceChild]],
  ]);
  const tree = {
    async $$(selector: string) {
      const match = /title == '(.+)'/.exec(selector);
      if (match?.[1] === undefined) return [];
      return (byName.get(match[1]) ?? []).map((layer) => elements.get(layer));
    },
  };
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        return selector.includes("Layer tree") ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const clicked: FakeLayer[] = [];
  const input = noopInput();
  input.clickControl = async (element) => {
    const layer = [...elements].find(([, candidate]) => candidate === element)?.[0];
    if (layer === undefined) throw new Error("unknown fake layer");
    layer.selected = true;
    clicked.push(layer);
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).selectLayerPath([parent.name, instanceChild.name]);

  assert.deepEqual(clicked, [parent, instanceChild]);
});
