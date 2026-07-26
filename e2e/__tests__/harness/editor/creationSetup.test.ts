import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import type { Input } from "../../../harness/core/input/input.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../../harness/core/runtime/target.ts";
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../harness/core/runtime/automationProfile.ts";
import { createCreationSetup } from "../../../harness/editor/creationSetup.ts";
import { noopPointerInput } from "../core/input/_fakeInput.ts";

interface RecordedControl {
  readonly elementId: string;
  readonly name: string;
  setValue(value: string): Promise<void>;
}

const CONTROL_NAMES = [
  "E2E viewport x",
  "Focus E2E viewport x",
  "E2E viewport y",
  "Focus E2E viewport y",
  "E2E viewport scale",
  "Focus E2E viewport scale",
  "Apply E2E viewport",
] as const;

function installControls(
  target: Readonly<E2ETarget>,
  log: string[],
): ReadonlyMap<string, RecordedControl> {
  const controls = new Map<string, RecordedControl>(
    CONTROL_NAMES.map((name) => [
      name,
      {
        elementId: name,
        name,
        async setValue(value: string) {
          log.push(`setValue:${name}:${value}`);
        },
      },
    ]),
  );
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        const match = CONTROL_NAMES.find((name) =>
          target.host === "web"
            ? selector === `aria/${name}`
            : selector.includes(`'${name}'`),
        );
        return match === undefined ? [] : [controls.get(match)];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  return controls;
}

function recordedInput(log: string[]): Input {
  const pointer = noopPointerInput();
  return {
    ...pointer,
    async releaseAll() {},
    keyboard: {
      async press(chord: string) {
        log.push(`press:${chord}`);
      },
      async type(value: string) {
        log.push(`type:${value}`);
      },
    },
    async clickControl(element: WebdriverIO.Element) {
      const control = element as unknown as RecordedControl;
      log.push(`click:${control.name}`);
    },
  };
}

test("native viewport setup replaces values through physical focus and keyboard input", async () => {
  const log: string[] = [];
  installControls(MACOS_TARGET, log);

  await createCreationSetup(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    recordedInput(log),
  ).setViewport({
    x: -125.5,
    y: 42,
    scale: 3.25,
  });

  assert.deepEqual(log, [
    "click:Focus E2E viewport x",
    "press:Meta+a",
    "type:-125.5",
    "click:Focus E2E viewport y",
    "press:Meta+a",
    "type:42",
    "click:Focus E2E viewport scale",
    "press:Meta+a",
    "type:3.25",
    "click:Apply E2E viewport",
  ]);
});

test("web viewport setup preserves direct WebDriver value assignment", async () => {
  const log: string[] = [];
  installControls(WEB_TARGET, log);

  await createCreationSetup(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordedInput(log),
  ).setViewport({
    x: -125.5,
    y: 42,
    scale: 3.25,
  });

  assert.deepEqual(log, [
    "setValue:E2E viewport x:-125.5",
    "setValue:E2E viewport y:42",
    "setValue:E2E viewport scale:3.25",
    "click:Apply E2E viewport",
  ]);
});
