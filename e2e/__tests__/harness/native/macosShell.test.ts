import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createMacOsShell } from "../../../harness/native/macosShell.ts";
import { MACOS_EMBEDDED_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { MACOS_TARGET } from "../../../harness/core/runtime/target.ts";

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
