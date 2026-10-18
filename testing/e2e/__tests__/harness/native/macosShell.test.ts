import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createMacOsShell } from "../../../harness/native/macosShell.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../harness/core/runtime/automationProfile.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";
import { NATIVE_E2E_PROFILE } from "../../../config/nativeE2EArtifact.ts";

test("embedded automation rejects direct macOS shell use before a driver command", async () => {
  let driverCommands = 0;
  _setGlobal(
    "browser",
    {
      async performActions() {
        driverCommands += 1;
      },
      async releaseActions() {
        driverCommands += 1;
      },
    },
    false,
  );

  await assert.rejects(
    createMacOsShell(MACOS_TARGET, MACOS_EMBEDDED_PROFILE).closeWindow(),
    /No native adapter registered.*macos-embedded/,
  );
  assert.equal(driverCommands, 0);
});

test("Mac2 foreground and deep-link commands target the configured native bundle", async () => {
  const commands: Array<readonly [string, unknown]> = [];
  _setGlobal(
    "browser",
    {
      async execute(command: string, parameters: unknown) {
        commands.push([command, parameters]);
      },
    },
    false,
  );

  const shell = createMacOsShell(MACOS_TARGET, MACOS_MAC2_PROFILE);
  await shell.reopenWindow();
  await shell.openDeepLink("crystal://e2e/private");

  assert.deepEqual(commands, [
    ["macos: activateApp", { bundleId: NATIVE_E2E_PROFILE.identifier }],
    [
      "macos: deepLink",
      {
        url: "crystal://e2e/private",
        bundleId: NATIVE_E2E_PROFILE.identifier,
      },
    ],
  ]);
});

for (const text of [
  "",
  "https://example.test/app?name=one",
  "Zażółć 日本語 🧪\nsecond line",
]) {
  test(`Mac2 clipboard uses its native execute methods with exact UTF-8 base64: ${JSON.stringify(text)}`, async () => {
    const commands: Array<readonly [string, unknown]> = [];
    const encoded = Buffer.from(text, "utf8").toString("base64");
    _setGlobal(
      "browser",
      {
        async getClipboard() {
          throw new Error("Unsupported execute method 'mobile: getClipboard'");
        },
        async setClipboard() {
          throw new Error("Unsupported execute method 'mobile: setClipboard'");
        },
        async execute(command: string, parameters: unknown) {
          commands.push([command, parameters]);
          return command === "macos: getClipboard" ? encoded : undefined;
        },
      },
      false,
    );
    const shell = createMacOsShell(MACOS_TARGET, MACOS_MAC2_PROFILE);
    assert.equal(await shell.readClipboard(), text);
    await shell.writeClipboard(text);
    assert.deepEqual(commands, [
      ["macos: getClipboard", { contentType: "plaintext" }],
      ["macos: setClipboard", { content: encoded, contentType: "plaintext" }],
    ]);
  });
}
for (const response of [null, 12, { content: "not-a-string" }]) {
  test(`Mac2 clipboard refuses a non-string transport response: ${JSON.stringify(response)}`, async () => {
    _setGlobal(
      "browser",
      {
        async execute() {
          return response;
        },
      },
      false,
    );
    await assert.rejects(
      createMacOsShell(MACOS_TARGET, MACOS_MAC2_PROFILE).readClipboard(),
      /Mac2 clipboard content must be a base64 string/,
    );
  });
}
for (const [target, profile, error] of [
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE, /No native adapter registered/],
  [
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    /Capability \"nativeClipboard\" is unavailable/,
  ],
] as const) {
  test(`${profile.id} refuses native clipboard before any driver operation`, async () => {
    let calls = 0;
    _setGlobal(
      "browser",
      {
        async execute() {
          calls++;
        },
        async getClipboard() {
          calls++;
        },
        async setClipboard() {
          calls++;
        },
      },
      false,
    );
    const shell = createMacOsShell(target, profile);
    await assert.rejects(shell.readClipboard(), error);
    await assert.rejects(shell.writeClipboard("value"), error);
    assert.equal(calls, 0);
  });
}
