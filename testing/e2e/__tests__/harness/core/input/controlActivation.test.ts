import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { browser, _setGlobal } from "@wdio/globals";

import { encodeNativePointerProgram } from "../../../../harness/core/input/encoding/nativePointer.ts";
import {
  clickGesture,
  rightClickGesture,
} from "../../../../harness/core/input/gesture.ts";
import { encodeW3cInputProgram } from "../../../../harness/core/input/encoding/w3c.ts";
import { createInput } from "../../../../harness/core/input/input.ts";
import { viewportPoint } from "../../../../harness/core/input/program.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../../harness/core/runtime/automationProfile.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from "../../../../services/nativeRuntime/pointerProtocol.ts";
import { createControlActivation } from "../../../../harness/core/input/controlActivation.ts";
import { KEYBOARD_FOCUS_TARGET_QUESTION } from "../../../../harness/core/input/controlKeyboardFocus.ts";
import { isPointerAimQuestion, UNOBSTRUCTED_AIM } from "./_fakeInput.ts";

test("embedded control activation uses the transformed DOM rect for its ordinary native click", async () => {
  const layoutRect = { x: 10, y: 20, width: 80, height: 40 } as const;
  const visualRect = { x: 20, y: 30, width: 88, height: 44 } as const;
  const rectCalls: string[] = [];
  const domRectCalls: string[] = [];
  const scrollCalls: unknown[] = [];
  const nativeRequests: unknown[] = [];
  const w3cCalls: unknown[] = [];
  const macosClickCalls: unknown[] = [];
  const elementClickCalls: number[] = [];
  _setGlobal(
    "browser",
    {
      async crystalActivateMainWindow() {},
      async getElementRect(elementId: string) {
        rectCalls.push(elementId);
        return layoutRect;
      },
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        nativeRequests.push(request);
        return {
          status: "success",
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: "perform",
          programId: request.programId,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: { x: 50, y: 40 },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: [],
        };
      },
      async performActions(sources: unknown) {
        w3cCalls.push(sources);
      },
      async releaseActions() {
        w3cCalls.push("release");
      },
      // One `execute` channel, two callers. A macOS click arrives as a NAMED
      // command with parameters; a scroll arrives as a FUNCTION plus the node
      // and the block it wants. Telling them apart by the first argument's type
      // is what lets this fake answer both without either seeing the other's
      // traffic.
      async execute(command: unknown, ...parameters: unknown[]) {
        if (typeof command === "function") {
          scrollCalls.push(parameters[parameters.length - 1]);
          return undefined;
        }
        macosClickCalls.push({ command, parameters: parameters[0] });
        return undefined;
      },
    },
    false,
  );
  const element = {
    elementId: "embedded-toolbar-control",
    async waitForStable() {},
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return UNOBSTRUCTED_AIM;
      domRectCalls.push("embedded-toolbar-control");
      return JSON.stringify(visualRect);
    },
    async click() {
      elementClickCalls.push(1);
    },
  };

  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickControl(element);

  assert.deepEqual(rectCalls, []);
  assert.deepEqual(scrollCalls, ["nearest"]);
  assert.deepEqual(domRectCalls, ["embedded-toolbar-control"]);
  assert.deepEqual(nativeRequests, [
    encodeNativePointerProgram(clickGesture(viewportPoint(64, 52))),
  ]);
  assert.deepEqual(w3cCalls, []);
  assert.deepEqual(macosClickCalls, []);
  assert.deepEqual(elementClickCalls, []);
});

/**
 * A right-click is not a variant of a click here — it is the same PROMISE
 * about where the pointer lands, kept for the other button. The two tests
 * below are the two halves of that promise: the press is aimed at the
 * control's own point, and a point that is not the control's is refused
 * rather than pressed.
 *
 * They exist because the bug they describe had no symptom. A rectangle
 * measured out of a scrolling list stays a valid rectangle after the list
 * moves, so a right-click at one landed 336px below the window and the only
 * thing anyone saw was a context menu that never opened.
 */
function fakeWebInputBrowser(
  performed: unknown[],
  scrollCalls: unknown[] = [],
) {
  return {
    isBidi: true,
    async browsingContextGetTree() {
      return { contexts: [{ context: "top-level-context" }] };
    },
    async inputPerformActions(parameters: { readonly actions: unknown }) {
      performed.push(parameters.actions);
    },
    async inputReleaseActions() {},
    // Scrolling a control into view is a question for the DOCUMENT, not a
    // wheel gesture — see `scrollControlIntoView`. The block it asks for is
    // the last argument.
    async execute(_fn: unknown, ...args: unknown[]) {
      scrollCalls.push(args[args.length - 1]);
      return undefined;
    },
  };
}

function fakeWebControl(
  bounds: Readonly<{ x: number; y: number; width: number; height: number }>,
  aim: string,
): WebdriverIO.Element {
  return {
    elementId: "token-chip",
    async execute(_script: unknown, question?: unknown) {
      if (isPointerAimQuestion(question)) return aim;
      return JSON.stringify(bounds);
    },
  } as unknown as WebdriverIO.Element;
}

test("a right-clicked control is scrolled into reach and pressed at its own point", async () => {
  const performed: unknown[] = [];
  const scrollCalls: unknown[] = [];
  _setGlobal("browser", fakeWebInputBrowser(performed, scrollCalls), false);

  await createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).rightClickControl(
    fakeWebControl({ x: 40, y: 300, width: 80, height: 24 }, UNOBSTRUCTED_AIM),
  );

  assert.deepEqual(scrollCalls, ["nearest"]);
  assert.deepEqual(performed, [
    encodeW3cInputProgram(rightClickGesture(viewportPoint(80, 312))),
  ]);
});

test("a right-click at a point the control does not own is refused, naming what is there", async () => {
  const performed: unknown[] = [];
  const scrollCalls: unknown[] = [];
  // Faithful to WDIO: the condition is polled and exhausting the attempts
  // throws the caller's own timeout message.
  const pollingBrowser = {
    ...fakeWebInputBrowser(performed, scrollCalls),
    async waitUntil(
      condition: () => Promise<boolean>,
      options: { readonly timeoutMsg: string },
    ) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await condition()) return true;
      }
      throw new Error(options.timeoutMsg);
    },
  };
  _setGlobal("browser", pollingBrowser, false);
  const covered = JSON.stringify({
    point: { x: 80, y: 1056 },
    rect: { x: 40, y: 1044, width: 80, height: 24 },
    viewport: { width: 1200, height: 720 },
    hit: null,
  });

  await assert.rejects(
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE).rightClickControl(
      fakeWebControl({ x: 40, y: 1044, width: 80, height: 24 }, covered),
    ),
    /last observed: .*nothing at point .*outside the window/s,
  );
  assert.deepEqual(performed, []);
});

for (const trapped of [false, true]) {
  test(`a fully covered editable field ${trapped ? "reports a keyboard focus trap" : "takes focus through native Option-Tab programs"}`, async () => {
    let activeIndex = 0;
    const performed: unknown[] = [];
    const driver = {
      async crystalActivateMainWindow() {},
      async execute(_script: unknown, ...args: unknown[]) {
        if (typeof args[0] !== "object") return;
        return {
          focused: activeIndex === 2,
          count: 4,
          targetIndex: 2,
          activeIndex,
        };
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { timeoutMsg: string },
      ) {
        for (let step = 0; step < 3; step++) if (await condition()) return true;
        throw new Error(options.timeoutMsg);
      },
    };
    _setGlobal("browser", driver, false);
    const field = {
      elementId: "covered-field",
      async waitForStable() {},
      async execute(_script: unknown, question?: unknown) {
        if (question === KEYBOARD_FOCUS_TARGET_QUESTION) return true;
        if (isPointerAimQuestion(question))
          return JSON.stringify({
            point: { x: 1098, y: 400 },
            rect: { x: 1066, y: 391, width: 64, height: 18 },
            viewport: { width: 1200, height: 800 },
            hit: "<span>",
          });
        return JSON.stringify({ x: 1066, y: 391, width: 64, height: 18 });
      },
    };
    const activation = createControlActivation(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      {
        driver: browser,
        async executeProgram(program) {
          performed.push(program);
          const actions = program.ticks.flatMap((t) => t.actions);
          assert.ok(actions.every((a) => a.device === "key"));
          assert.ok(
            actions.some(
              (a) =>
                a.type === "keyDown" &&
                a.kind === "physicalKey" &&
                a.key === "Alt",
            ),
          );
          const backward = actions.some(
            (a) =>
              a.type === "keyDown" &&
              a.kind === "physicalKey" &&
              a.key === "Shift",
          );
          if (!trapped)
            activeIndex = (activeIndex + (backward ? -1 : 1) + 4) % 4;
        },
      },
    );
    const action = activation
      .prepare(field, { mustBeAimed: "takes-focus" })
      .then((a) => a.activate());
    if (trapped) {
      await assert.rejects(action, /Keyboard navigation did not focus/);
      assert.equal(performed.length, 5);
    } else {
      await action;
      assert.equal(activeIndex, 2);
      assert.equal(performed.length, 2);
    }
  });
}

test("a native point click activates its window before waiting for layout and uses the final position", async () => {
  let active = false;
  let moving = true;
  const requests: NativePointerProgramRequest[] = [];
  const control = {
    localName: "button",
    contains: (hit: unknown) => hit === control,
    getAttribute: () => "Shapes menu",
    getBoundingClientRect: () => ({
      x: moving ? 10 : 100,
      y: 20,
      width: 80,
      height: 40,
    }),
  };
  _setGlobal(
    "browser",
    {
      async execute() {},
      async crystalActivateMainWindow() {
        active = true;
      },
      async crystalPerformNativePointer(
        request: NativePointerProgramRequest,
      ): Promise<NativePerformSuccess> {
        assert.equal(
          moving,
          false,
          "a successful hit check during movement must not authorize the click",
        );
        requests.push(request);
        return {
          status: "success",
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: "perform",
          programId: request.programId,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          nativeDispatchLog: [],
          finalPointerState: {
            position: { x: 140, y: 40 },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
        };
      },
    },
    false,
  );
  const element = {
    elementId: "moving-control",
    async waitForStable() {
      assert.equal(
        active,
        true,
        "layout cannot be observed in an inactive native window",
      );
      moving = false;
    },
    async execute(script: unknown, question?: unknown, relative?: unknown) {
      assert.equal(typeof script, "function");
      return runInNewContext(
        `(${String(script)})(control, question, relative)`,
        {
          control,
          question,
          relative,
          window: { innerWidth: 1200, innerHeight: 800 },
          document: { elementFromPoint: () => control },
        },
      );
    },
  };
  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickControl(element);
  assert.deepEqual(requests, [
    encodeNativePointerProgram(clickGesture(viewportPoint(140, 40))),
  ]);
});
