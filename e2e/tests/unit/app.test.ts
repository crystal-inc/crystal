import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createApp } from "../../harness/core/app.js";
import { selectorForAccessibleName } from "../../harness/core/element.js";
import { MACOS_TARGET, WEB_TARGET, type E2ETarget } from "../../harness/core/target.js";

interface FakeElement {
  readonly name: string;
  readonly elementId: string;
  isSelected?(): Promise<boolean>;
}

function withTargetEnv<T>(target: Readonly<E2ETarget>, run: () => Promise<T>): Promise<T> {
  const previous = process.env.GLAZE_E2E_TARGET;
  process.env.GLAZE_E2E_TARGET = target.id;
  return run().finally(() => {
    if (previous === undefined) delete process.env.GLAZE_E2E_TARGET;
    else process.env.GLAZE_E2E_TARGET = previous;
  });
}

function installFixtureBrowser(target: Readonly<E2ETarget>, renderer: "expected" | "pixi" = "expected") {
  let screen: "picker" | "editor" = "picker";
  let preferencesOpen = false;
  let accessibilityEnabled = false;
  let pointerX = -1;
  const urls: string[] = [];
  const clicked: string[] = [];
  const rects = new Map<string, { x: number; y: number; width: number; height: number }>();

  const element = (
    name: string,
    x: number,
    selected?: () => boolean,
  ): FakeElement => {
    rects.set(name, { x, y: 0, width: 100, height: 20 });
    return {
      name,
      elementId: name,
      ...(selected === undefined
      ? {}
      : {
          async isSelected() {
            return selected();
          },
        }),
    };
  };

  const fixtureButton = element("fixture", 0);
  const preferencesHeader = element("preferences", 100);
  const preferenceToggle = element("toggle", 200, () => accessibilityEnabled);
  const diagnostic = element("diagnostic", 300);
  const canvas = element("canvas", 400);

  const expectedDiagnostic = target.renderer === "wasm"
    ? "Canvas renderer: WASM"
    : "Canvas renderer: Metal";

  function matches(name: string): readonly FakeElement[] {
    if (name === "Open E2E fixture: single rectangle" && screen === "picker") return [fixtureButton];
    if (screen !== "editor") return [];
    if (name === expectedDiagnostic && renderer === "expected") return [diagnostic];
    if (name === "Canvas renderer: Pixi" && renderer === "pixi") return [diagnostic];
    if (name === "Preferences") return [preferencesHeader];
    if (name === "Adapt canvas for screen readers" && preferencesOpen) return [preferenceToggle];
    if (name === "Canvas" && accessibilityEnabled) return [canvas];
    return [];
  }

  const names = [
    "Open E2E fixture: single rectangle",
    "Canvas renderer: WASM",
    "Canvas renderer: Metal",
    "Canvas renderer: Pixi",
    "Preferences",
    "Adapt canvas for screen readers",
    "Canvas",
  ];
  const selectorToName = new Map(names.map((name) => [selectorForAccessibleName(target, name), name]));

  const action = {
    move(parameters: { x: number }) {
      pointerX = parameters.x;
      return this;
    },
    down() {
      return this;
    },
    up() {
      return this;
    },
    async perform() {
      if (pointerX === 50) {
        clicked.push("fixture");
        screen = "editor";
      } else if (pointerX === 150) {
        clicked.push("preferences");
        preferencesOpen = true;
      } else if (pointerX === 250) {
        clicked.push("toggle");
        accessibilityEnabled = true;
      }
    },
  };

  _setGlobal(
    "browser",
    {
      async url(value: string) {
        urls.push(value);
      },
      async $$(selector: string) {
        const name = selectorToName.get(selector);
        return name === undefined ? [] : matches(name);
      },
      async getElementRect(elementId: string) {
        const rect = rects.get(elementId);
        if (rect === undefined) throw new Error(`Unknown fake element ${elementId}`);
        return rect;
      },
      action(type: string) {
        assert.equal(type, "pointer");
        return action;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error("fake timeout");
      },
    },
    false,
  );

  return { urls, clicked };
}

for (const target of [WEB_TARGET, MACOS_TARGET] as const) {
  test(`fixture setup on ${target.id} uses visible controls and exact renderer`, async () => {
    await withTargetEnv(target, async () => {
      const recording = installFixtureBrowser(target);

      await createApp(target).openFixture("single-rectangle");

      assert.deepEqual(recording.urls, target.host === "web" ? ["/"] : []);
      assert.deepEqual(recording.clicked, ["fixture", "preferences", "toggle"]);
    });
  });
}

test("fixture setup fails immediately on Pixi instead of accepting a fallback renderer", async () => {
  await withTargetEnv(WEB_TARGET, async () => {
    installFixtureBrowser(WEB_TARGET, "pixi");

    await assert.rejects(
      createApp(WEB_TARGET).openFixture("single-rectangle"),
      /Pixi.*web-chromium-wasm/i,
    );
  });
});
