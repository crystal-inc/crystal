import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createApp } from "../../../../harness/core/lifecycle/app.ts";
import { selectorForAccessibleName } from "../../../../harness/core/accessibility/element.ts";
import { configureExecution } from "../../../../harness/core/runtime/execution.ts";
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  type AutomationProfile,
} from "../../../../harness/core/runtime/automationProfile.ts";
import {
  beginTestFile,
  endTestFile,
} from "../../../../harness/core/runtime/testFile.ts";
import { createInput } from "../../../../harness/core/input/input.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
  setActiveTarget,
  type E2ETarget,
} from "../../../../harness/core/runtime/target.ts";
import { createHarness } from "../../../../harness/index.ts";
import { testExecution } from "../../../support/executionTestUtils.ts";
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from "../../../../services/nativePointer/protocol.ts";

interface FakeElement {
  readonly name: string;
  readonly elementId: string;
  getAttribute?(name: string): Promise<string | null>;
  getProperty?(name: string): Promise<unknown>;
  isSelected?(): Promise<boolean>;
  $$(selector: string): Promise<readonly FakeElement[]>;
}

function installFixtureBrowser(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  options: Readonly<{
    initialAccessibilityEnabled?: boolean;
    initialScreen?: "picker" | "editor";
    cheapResetFails?: boolean;
    toggleWorks?: boolean;
  }> = {},
) {
  let screen: "picker" | "editor" = options.initialScreen ?? "picker";
  let preferencesOpen = false;
  let accessibilityEnabled = options.initialAccessibilityEnabled ?? false;
  let resetGeneration = screen === "editor" ? 1 : 0;
  let resetState: "idle" | "ready" | "failed" =
    screen === "editor" ? "ready" : "idle";
  let pointerX = -1;
  const urls: string[] = [];
  const relaunches: string[] = [];
  const clicked: string[] = [];
  const selectors: string[] = [];
  const visualCalls: string[] = [];
  const resetStatusReads: string[] = [];
  const rects = new Map<
    string,
    { x: number; y: number; width: number; height: number }
  >();

  const element = (
    name: string,
    x: number,
    selected?: () => boolean,
  ): FakeElement => {
    rects.set(name, { x, y: 0, width: 100, height: 20 });
    return {
      name,
      elementId: name,
      async $$() {
        return [];
      },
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
  Object.assign(preferenceToggle, {
    async getAttribute(name: string) {
      if (automationProfile.id === "macos-mac2" && name === "value") {
        return accessibilityEnabled ? "1" : "0";
      }
      return null;
    },
    async getProperty(name: string) {
      if (automationProfile.id !== "macos-mac2" && name === "checked") {
        return accessibilityEnabled;
      }
      return undefined;
    },
    async isSelected() {
      return false;
    },
  });
  const diagnostic = element("diagnostic", 300);
  const resetStatus = element("reset-status", 600);
  Object.assign(resetStatus, {
    async getAttribute(name: string) {
      resetStatusReads.push(name);
      if (name !== "value") return null;
      if (resetState === "idle") {
        return JSON.stringify({
          state: "idle",
          generation: 0,
          bootId: "boot-1",
          engineId: null,
        });
      }
      if (resetState === "failed") {
        return JSON.stringify({
          state: "failed",
          fixtureId: "single-rectangle",
          generation: resetGeneration,
          bootId: "boot-1",
          engineId: "engine-1",
          reason: "simulated reset failure",
          timings: {},
        });
      }
      return JSON.stringify({
        state: "ready",
        fixtureId: "single-rectangle",
        generation: resetGeneration,
        bootId: "boot-1",
        engineId: "engine-1",
        timings: {},
      });
    },
  });
  const resetControl = element("reset-control", 700);
  const rectangle = element("rectangle", 500);
  const canvasBase = element("canvas", 400);
  const canvas: FakeElement = {
    ...canvasBase,
    async $$(selector: string) {
      selectors.push(selector);
      return selector ===
        selectorForAccessibleName(
          target,
          automationProfile,
          "Movable rectangle",
        )
        ? [rectangle]
        : [];
    },
  };

  const expectedDiagnostic =
    target.renderer === "wasm"
      ? "Canvas renderer: WASM"
      : "Canvas renderer: Metal";

  function matches(name: string): readonly FakeElement[] {
    if (name === "Open E2E fixture: single rectangle" && screen === "picker")
      return [fixtureButton];
    if (screen !== "editor") return [];
    if (name === expectedDiagnostic) return [diagnostic];
    if (name === "E2E reset status") return [resetStatus];
    if (name === "Reset E2E fixture: single-rectangle") return [resetControl];
    if (name === "Preferences") return [preferencesHeader];
    if (name === "Adapt canvas for screen readers" && preferencesOpen)
      return [preferenceToggle];
    if (name === "Canvas" && accessibilityEnabled) return [canvas];
    return [];
  }

  const names = [
    "Open E2E fixture: single rectangle",
    "Canvas renderer: WASM",
    "Canvas renderer: Metal",
    "Preferences",
    "Adapt canvas for screen readers",
    "Canvas",
    "E2E reset status",
    "Reset E2E fixture: single-rectangle",
  ];
  const selectorToName = new Map(
    names.map((name) => [
      selectorForAccessibleName(target, automationProfile, name),
      name,
    ]),
  );

  function performClickAt(x: number): void {
    if (x === 50) {
      clicked.push("fixture");
      screen = "editor";
    } else if (x === 150) {
      clicked.push("preferences");
      preferencesOpen = true;
    } else if (x === 250) {
      clicked.push("toggle");
      if (options.toggleWorks !== false) {
        accessibilityEnabled = !accessibilityEnabled;
      }
    } else if (x === 750) {
      clicked.push("reset");
      resetGeneration += 1;
      resetState = options.cheapResetFails === true ? "failed" : "ready";
    }
  }

  const action = {
    move(parameters: { x: number }) {
      pointerX = parameters.x;
      return this;
    },
    down() {
      return this;
    },
    pause() {
      return this;
    },
    up() {
      return this;
    },
    async perform() {
      performClickAt(pointerX);
    },
  };

  _setGlobal(
    "browser",
    {
      isBidi: target.host === "web",
      async url(value: string) {
        urls.push(value);
      },
      async reloadSession() {
        relaunches.push("reloadSession");
        screen = "picker";
        preferencesOpen = false;
        accessibilityEnabled = false;
        resetGeneration = 0;
        resetState = "idle";
      },
      async browsingContextGetTree() {
        return { contexts: [{ context: "fixture-context" }] };
      },
      async inputPerformActions(parameters: {
        actions: readonly {
          actions: readonly { type: string; x?: number }[];
        }[];
      }) {
        const x = parameters.actions[0]?.actions.find(
          (step) => step.type === "pointerMove",
        )?.x;
        if (x !== undefined) performClickAt(x);
      },
      async inputReleaseActions() {},
      async releaseActions() {},
      async glazeReleaseNativePointer() {
        return {
          status: "success",
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: "release_all",
          executedEventCount: 0,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: null,
            pressedButtons: [],
            pressedModifiers: [],
          },
        } as const;
      },
      async glazePerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        const move = request.ticks
          .flatMap((tick) => tick.actions)
          .findLast((step) => step.type === "pointerMove");
        if (move !== undefined) performClickAt(move.x);
        return {
          status: "success",
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: "perform",
          programId: request.programId,
          executedEventCount: request.ticks.reduce(
            (count, tick) => count + tick.actions.length,
            0,
          ),
          elapsedDurationMs: request.ticks.reduce(
            (duration, tick) => duration + tick.durationMs,
            0,
          ),
          finalPointerState: {
            position: move === undefined ? null : { x: move.x, y: move.y },
            pressedButtons: [],
            pressedModifiers: [],
          },
          nativeDispatchLog: [],
        };
      },
      async $$(selector: string) {
        selectors.push(selector);
        const name = selectorToName.get(selector);
        return name === undefined ? [] : matches(name);
      },
      async getElementRect(elementId: string) {
        const rect = rects.get(elementId);
        if (rect === undefined)
          throw new Error(`Unknown fake element ${elementId}`);
        return rect;
      },
      action(type: string) {
        assert.equal(type, "pointer");
        return action;
      },
      async execute(
        script: string | ((accessibleName: string) => string),
        commandArguments:
          | Readonly<{
              elementId?: string;
              x?: number;
              y?: number;
            }>
          | string,
      ) {
        if (typeof script === "function") {
          assert.equal(commandArguments, "E2E reset status");
          return await resetStatus.getAttribute?.("value");
        }
        assert.equal(script, "macos: click");
        if (typeof commandArguments === "string") {
          throw new Error("Fake coordinate click requires arguments");
        }
        if (commandArguments.elementId !== undefined) {
          const rect = rects.get(commandArguments.elementId);
          if (rect === undefined) {
            throw new Error(
              `Unknown fake element ${commandArguments.elementId}`,
            );
          }
          performClickAt(rect.x + rect.width / 2);
          return;
        }
        if (commandArguments.x === undefined) {
          throw new Error("Fake coordinate click requires x");
        }
        performClickAt(commandArguments.x);
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error("fake timeout");
      },
      async checkElement(element: FakeElement, tag: string) {
        visualCalls.push(`${element.elementId}:${tag}`);
        return 0;
      },
    },
    false,
  );

  return {
    urls,
    relaunches,
    clicked,
    selectors,
    visualCalls,
    resetStatusReads,
  };
}

for (const automationProfile of [
  MACOS_MAC2_PROFILE,
  MACOS_EMBEDDED_PROFILE,
] as const) {
  test(`failed cheap reset on ${automationProfile.id} relaunches exactly once before reopening the fixture`, async () => {
    const recording = installFixtureBrowser(MACOS_TARGET, automationProfile, {
      initialAccessibilityEnabled: true,
      initialScreen: "editor",
      cheapResetFails: true,
    });

    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).openFixture("single-rectangle");

    assert.deepEqual(recording.relaunches, ["reloadSession"]);
    assert.deepEqual(recording.clicked, [
      "reset",
      "fixture",
      "preferences",
      "toggle",
    ]);
  });

  test(`initial cold and successful cheap setup on ${automationProfile.id} preserve the native session`, async () => {
    const coldRecording = installFixtureBrowser(
      MACOS_TARGET,
      automationProfile,
    );
    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).openFixture("single-rectangle");
    assert.deepEqual(coldRecording.relaunches, []);

    const cheapRecording = installFixtureBrowser(
      MACOS_TARGET,
      automationProfile,
      {
        initialAccessibilityEnabled: true,
        initialScreen: "editor",
      },
    );
    await createApp(
      MACOS_TARGET,
      automationProfile,
      createInput(MACOS_TARGET, automationProfile),
    ).openFixture("single-rectangle");
    assert.deepEqual(cheapRecording.relaunches, []);
    assert.deepEqual(cheapRecording.clicked, ["reset"]);
  });
}

for (const [target, automationProfile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`fixture setup on ${target.id} uses visible controls and exact renderer`, async () => {
    const recording = installFixtureBrowser(target, automationProfile);

    await createApp(
      target,
      automationProfile,
      createInput(target, automationProfile),
    ).openFixture("single-rectangle");

    assert.deepEqual(recording.urls, target.host === "web" ? ["/"] : []);
    assert.deepEqual(recording.relaunches, []);
    assert.deepEqual(recording.clicked, ["fixture", "preferences", "toggle"]);
    assert.deepEqual(recording.resetStatusReads, ["value"]);
  });

  test(`fixture setup on ${target.id} leaves an already-enabled preference on`, async () => {
    const recording = installFixtureBrowser(target, automationProfile, {
      initialAccessibilityEnabled: true,
    });

    await createApp(
      target,
      automationProfile,
      createInput(target, automationProfile),
    ).openFixture("single-rectangle");

    assert.deepEqual(recording.clicked, ["fixture", "preferences"]);
  });

  test(`fixture setup on ${target.id} fails if the preference stays disabled after one click`, async () => {
    const recording = installFixtureBrowser(target, automationProfile, {
      toggleWorks: false,
    });

    await assert.rejects(
      createApp(
        target,
        automationProfile,
        createInput(target, automationProfile),
      ).openFixture("single-rectangle"),
      /accessibility preference.*enabled/i,
    );
    assert.deepEqual(recording.clicked, ["fixture", "preferences", "toggle"]);
  });
}

test("one canonical target survives active-target mutation across app, editor, locator, and visual", async () => {
  setActiveTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(testExecution(WEB_TARGET, WEB_CHROMIUM_PROFILE));
  const recording = installFixtureBrowser(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const harness = createHarness();
  // Mutating the active target AFTER createHarness() must not retarget the
  // harness — the target is captured once at construction.
  setActiveTarget(MACOS_TARGET);

  assert.equal(harness.target, WEB_TARGET);
  assert.equal(harness.app.keyboard, harness.input.keyboard);
  await harness.app.openFixture("single-rectangle");
  const rectangle = await harness.editor.node("Movable rectangle");
  assert.deepEqual(await rectangle.bounds(), {
    x: 500,
    y: 0,
    width: 100,
    height: 20,
  });
  beginTestFile({ file: "/repo/e2e/specs/editor/move-node.e2e.ts" });
  try {
    await harness.editor.canvas.matchVisual("rectangle-moved");
  } finally {
    endTestFile();
  }

  assert.deepEqual(recording.urls, ["/"]);
  assert.deepEqual(recording.clicked, ["fixture", "preferences", "toggle"]);
  assert.deepEqual(recording.visualCalls, ["canvas:rectangle-moved"]);
  assert.equal(
    recording.selectors.some((selector) =>
      selector.startsWith("-ios predicate"),
    ),
    false,
  );
  assert.equal(
    recording.selectors.every((selector) => selector.startsWith("aria/")),
    true,
  );
});

test("harness construction rejects an execution profile for another target", () => {
  setActiveTarget(WEB_TARGET);
  configureExecution(testExecution(MACOS_TARGET));

  assert.throws(
    () => createHarness(),
    /execution profile.*macos-metal.*not active target.*web-chromium-wasm/i,
  );

  configureExecution(testExecution(WEB_TARGET));
});
