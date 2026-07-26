import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { clearActionTrace } from "../../../../harness/core/input/actionTrace.ts";
import { createInput } from "../../../../harness/core/input/input.ts";
import {
  createSession,
  prepareFixturePicker,
  recoverFixturePicker,
} from "../../../../harness/core/lifecycle/session.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../../harness/core/runtime/automationProfile.ts";
import { noopPointerInput } from "../input/_fakeInput.ts";

const LAUNCHER = { elementId: "reset-launcher" } as const;

/**
 * A browser that records an ordered log of the driver operations a session
 * primitive emits. It answers the accessible-name lookup + control click that
 * `reset` performs so the whole visible-launcher path is observable per target.
 */
function installSessionBrowser(): { readonly log: string[] } {
  const log: string[] = [];
  _setGlobal(
    "browser",
    {
      isBidi: true,
      async url(path: string) {
        log.push(`url:${path}`);
      },
      async refresh() {
        log.push("refresh");
      },
      async reloadSession() {
        log.push("reloadSession");
      },
      async deleteSession() {
        log.push("deleteSession");
      },
      async waitUntil(condition: () => Promise<boolean>) {
        log.push("waitUntil");
        assert.equal(await condition(), true);
        return true;
      },
      $$(selector: string) {
        log.push(`$$:${selector}`);
        return Promise.resolve([LAUNCHER]);
      },
      async getElementRect(elementId: string) {
        log.push(`getElementRect:${elementId}`);
        return { x: 10, y: 20, width: 30, height: 40 };
      },
      async browsingContextGetTree() {
        log.push("browsingContextGetTree");
        return { contexts: [{ context: "top-level-context" }] };
      },
      async inputPerformActions() {
        log.push("inputPerformActions");
      },
      async inputReleaseActions() {
        log.push("inputReleaseActions");
      },
      async execute(script: string) {
        log.push(`execute:${script}`);
      },
    },
    false,
  );
  return { log };
}

test("web session launch/reload/close each emit their single navigation command", async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.launch();
  await session.reload();
  await session.close();

  assert.deepEqual(log, ["url:/", "refresh", "deleteSession"]);
});

test("native session launch/reload relaunch the app and close ends the session", async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.launch();
  await session.reload();
  await session.close();

  assert.deepEqual(log, ["reloadSession", "reloadSession", "deleteSession"]);
});

test("fixture preparation navigates web while preserving the native driver session", async () => {
  const { log } = installSessionBrowser();

  await prepareFixturePicker(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  await prepareFixturePicker(MACOS_TARGET, MACOS_MAC2_PROFILE);

  assert.deepEqual(log, ["url:/"]);
});

test("fixture recovery navigates web and relaunches both native profiles", async () => {
  const { log } = installSessionBrowser();

  await recoverFixturePicker(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  await recoverFixturePicker(MACOS_TARGET, MACOS_MAC2_PROFILE);
  await recoverFixturePicker(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  assert.deepEqual(log, ["url:/", "reloadSession", "reloadSession"]);
});

test("web reset restarts to the picker then clears the fixture via its visible BiDi launcher", async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.reset();

  assert.deepEqual(log, [
    "url:/",
    "waitUntil",
    "$$:aria/Reset E2E fixture: single rectangle",
    "getElementRect:reset-launcher",
    "browsingContextGetTree",
    "inputPerformActions",
    "inputReleaseActions",
  ]);
});

test("native reset relaunches then clicks the visible launcher via the Mac2 command", async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.reset();

  assert.deepEqual(log, [
    "reloadSession",
    "waitUntil",
    "$$:-ios predicate string:title == 'Reset E2E fixture: single rectangle'",
    "getElementRect:reset-launcher",
    "execute:macos: click",
  ]);
});

test("embedded reset preserves the running driver/app session and uses the visible web control", async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    noopPointerInput(),
  );

  await session.reset();

  assert.ok(!log.includes("reloadSession"));
  assert.ok(!log.some((entry) => entry.startsWith("url:")));
  assert.ok(log.includes("$$:aria/Reset E2E fixture: single rectangle"));
});
