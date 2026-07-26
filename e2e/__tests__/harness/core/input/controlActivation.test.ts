import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { encodeNativePointerProgram } from "../../../../harness/core/input/encoding/nativePointer.ts";
import { clickGesture } from "../../../../harness/core/input/gesture.ts";
import { createInput } from "../../../../harness/core/input/input.ts";
import { viewportPoint } from "../../../../harness/core/input/program.ts";
import { MACOS_EMBEDDED_PROFILE } from "../../../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../../../harness/core/runtime/target.ts";
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
  type NativePointerProgramRequest,
} from "../../../../services/nativePointer/protocol.ts";

test("embedded control activation resolves DOM bounds and performs an ordinary native click at the center", async () => {
  const rect = { x: 10, y: 20, width: 80, height: 40 } as const;
  const rectCalls: string[] = [];
  const nativeRequests: unknown[] = [];
  const w3cCalls: unknown[] = [];
  const macosClickCalls: unknown[] = [];
  const elementClickCalls: number[] = [];
  _setGlobal(
    "browser",
    {
      async getElementRect(elementId: string) {
        rectCalls.push(elementId);
        return rect;
      },
      async glazePerformNativePointer(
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
      async execute(command: string, parameters: unknown) {
        macosClickCalls.push({ command, parameters });
      },
    },
    false,
  );
  const element = {
    elementId: "embedded-toolbar-control",
    async click() {
      elementClickCalls.push(1);
    },
  };

  await createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).clickControl(element);

  assert.deepEqual(rectCalls, ["embedded-toolbar-control"]);
  assert.deepEqual(nativeRequests, [
    encodeNativePointerProgram(clickGesture(viewportPoint(50, 40))),
  ]);
  assert.deepEqual(w3cCalls, []);
  assert.deepEqual(macosClickCalls, []);
  assert.deepEqual(elementClickCalls, []);
});
