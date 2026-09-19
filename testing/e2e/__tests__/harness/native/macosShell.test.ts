import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createMacOsShell } from "../../../harness/native/macosShell.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from "../../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../../harness/core/runtime/target.ts";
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
