import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createFileTransport } from "../../../harness/core/files.ts";
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";

test("web file import uses the registered upload adapter", async () => {
  const values: string[] = [];
  _setGlobal(
    "browser",
    {
      async uploadFile(path: string) {
        assert.match(path, /clean-import\.fig$/);
        return "remote://clean-import.fig";
      },
      async $() {
        return {
          async setValue(value: string) {
            values.push(value);
          },
        };
      },
    },
    false,
  );

  await createFileTransport(WEB_TARGET).importDocument("clean-import.fig");
  assert.deepEqual(values, ["remote://clean-import.fig"]);
});

test("a target without file-import capability fails before choosing an OS fallback", async () => {
  _setGlobal("browser", {}, false);

  await assert.rejects(
    createFileTransport(IOS_TARGET).importDocument("clean-import.fig"),
    (error: unknown) =>
      error instanceof CapabilityUnavailableError &&
      error.capability === "fileImport" &&
      error.targetId === IOS_TARGET.id,
  );
});
