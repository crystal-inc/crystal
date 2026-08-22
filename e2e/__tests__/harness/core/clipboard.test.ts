import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createClipboard } from "../../../harness/core/clipboard.ts";
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../harness/core/runtime/automationProfile.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";
import { noopInput } from "./input/_fakeInput.ts";
import { webNameSelector } from "./accessibility/_fakeAccessibility.ts";

const PAYLOAD = {
  plainText: "PASTED",
  html: "<strong>PASTED</strong>",
} as const;

test("web stages external clipboard data through the visible fixture controls", async () => {
  const calls: string[] = [];
  const payloadInput = {
    async setValue(value: string) {
      calls.push(`value:${value}`);
    },
  };
  const stageControl = { elementId: "stage-control" };
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        if (selector === webNameSelector("E2E external clipboard payload")) {
          return [payloadInput];
        }
        if (
          selector === webNameSelector("Stage E2E external clipboard payload")
        ) {
          return [stageControl];
        }
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const input = noopInput();
  input.clickControl = async (control) => {
    assert.equal(control, stageControl);
    calls.push("stage");
  };

  await createClipboard(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
  ).stageExternal(PAYLOAD);

  assert.deepEqual(calls, [
    `value:${JSON.stringify(PAYLOAD)}`,
    "stage",
  ]);
});

test("Mac2 stages external clipboard data atomically through the native page runtime", async () => {
  const requests: unknown[] = [];
  _setGlobal(
    "browser",
    {
      async crystalActivateAccessibleControl(request: unknown) {
        requests.push(request);
        return {
          status: "success",
          protocolVersion: 1,
          command: "activate_accessible_control",
        };
      },
    },
    false,
  );
  const input = noopInput();
  input.clickControl = async () => {
    throw new Error("native clipboard staging must not click hidden controls");
  };
  input.keyboard.type = async () => {
    throw new Error("native clipboard staging must not type into hidden inputs");
  };

  await createClipboard(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).stageExternal(PAYLOAD);

  assert.deepEqual(requests, [
    {
      controlName: "Stage E2E external clipboard payload",
      textInput: {
        name: "E2E external clipboard payload",
        value: JSON.stringify(PAYLOAD),
      },
    },
  ]);
});
