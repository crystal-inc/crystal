import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createSessionStorage } from "../../../../harness/core/lifecycle/sessionStorage.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../../harness/core/runtime/automationProfile.ts";

function installStorageBrowser(): { readonly log: string[] } {
  const log: string[] = [];
  const values = new Map<string, string>();
  _setGlobal(
    "browser",
    {
      async execute(
        _script: string,
        operation: string,
        payload: Readonly<Record<string, unknown>>,
      ) {
        log.push(`web:${operation}`);
        const key = typeof payload.key === "string" ? payload.key : "";
        if (operation === "get-session-storage-item") {
          return {
            kind: "session-storage-value",
            key,
            value: values.get(key) ?? null,
          };
        }
        if (operation === "set-session-storage-item") {
          values.set(key, String(payload.value));
          return { kind: "session-storage-mutated" };
        }
        if (operation === "remove-session-storage-item") {
          values.delete(key);
          return { kind: "session-storage-mutated" };
        }
        if (operation === "enable-session-storage-faults") {
          return {
            kind: "session-storage-faults",
            read: payload.read,
            write: payload.write,
          };
        }
        if (operation === "restore-session-storage-faults") {
          return {
            kind: "session-storage-faults",
            read: false,
            write: false,
          };
        }
        throw new Error(`Unexpected web operation ${operation}`);
      },
      async crystalGetSessionStorageItem(key: string) {
        log.push(`native:get:${key}`);
        return {
          status: "success",
          protocolVersion: 1,
          command: "get_session_storage_item",
          key,
          value: values.get(key) ?? null,
        };
      },
      async crystalSetSessionStorageItem(key: string, value: string) {
        log.push(`native:set:${key}:${value}`);
        values.set(key, value);
        return {
          status: "success",
          protocolVersion: 1,
          command: "set_session_storage_item",
        };
      },
      async crystalRemoveSessionStorageItem(key: string) {
        log.push(`native:remove:${key}`);
        values.delete(key);
        return {
          status: "success",
          protocolVersion: 1,
          command: "remove_session_storage_item",
        };
      },
      async crystalEnableSessionStorageFaults(
        faults: Readonly<{ read: boolean; write: boolean }>,
      ) {
        log.push(`native:fault:${faults.read}:${faults.write}`);
        return {
          status: "success",
          protocolVersion: 1,
          command: "enable_session_storage_faults",
          ...faults,
        };
      },
      async crystalRestoreSessionStorageFaults() {
        log.push("native:restore");
        return {
          status: "success",
          protocolVersion: 1,
          command: "restore_session_storage_faults",
          read: false,
          write: false,
        };
      },
    },
    false,
  );
  return { log };
}

for (const targetCase of [
  {
    name: "web",
    target: WEB_TARGET,
    profile: WEB_CHROMIUM_PROFILE,
    prefix: "web",
  },
  {
    name: "native",
    target: MACOS_TARGET,
    profile: MACOS_MAC2_PROFILE,
    prefix: "native",
  },
] as const) {
  test(`${targetCase.name} raw session storage preserves exact strings`, async () => {
    const { log } = installStorageBrowser();
    const storage = createSessionStorage(
      targetCase.target,
      targetCase.profile,
    );

    await storage.set("editor:text", '{"fontSize":16}');
    assert.equal(await storage.get("editor:text"), '{"fontSize":16}');
    await storage.remove("editor:text");
    assert.equal(await storage.get("editor:text"), null);

    assert.equal(log.length, 4);
    assert.ok(log.every((entry) => entry.startsWith(targetCase.prefix)));
  });
}

test("fault scope always restores after a failing assertion", async () => {
  const { log } = installStorageBrowser();
  const storage = createSessionStorage(MACOS_TARGET, MACOS_MAC2_PROFILE);
  const failure = new Error("product assertion");

  await assert.rejects(
    storage.withFaults({ read: true, write: false }, async () => {
      throw failure;
    }),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(log, ["native:fault:true:false", "native:restore"]);
});

test("raw session storage rejects blank keys before driver access", async () => {
  const { log } = installStorageBrowser();
  const storage = createSessionStorage(WEB_TARGET, WEB_CHROMIUM_PROFILE);

  await assert.rejects(storage.get(" "), /non-whitespace/i);
  assert.deepEqual(log, []);
});
