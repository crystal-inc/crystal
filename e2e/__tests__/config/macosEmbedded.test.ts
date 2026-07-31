import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { repoRoot } from "../../config/createWdioConfig.ts";
import { packagedMacosExecutablePath } from "../../harness/core/runtime/target.ts";

test("packagedMacosExecutablePath derives the executable inside the Tauri app bundle", () => {
  assert.equal(
    packagedMacosExecutablePath({ mode: "debug" }),
    resolve(
      repoRoot,
      "apps/native/src-tauri/target/debug/bundle/macos/glaze.app/Contents/MacOS/glaze-native",
    ),
  );
  assert.match(
    packagedMacosExecutablePath({ mode: "release" }),
    /target\/release\/bundle\/macos\/glaze\.app\/Contents\/MacOS\/glaze-native$/,
  );
});
