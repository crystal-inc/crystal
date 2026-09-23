import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { clearActionTrace } from '../../../../harness/core/input/actionTrace.ts';
import { createInput } from '../../../../harness/core/input/input.ts';
import {
  createSession,
  prepareWorkspacePicker,
  recoverApplicationSurface,
} from '../../../../harness/core/lifecycle/session.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import { noopPointerInput, isPointerAimQuestion, UNOBSTRUCTED_AIM } from '../input/_fakeInput.ts';
import { webNameSelector } from '../accessibility/_fakeAccessibility.ts';

/**
 * The launcher as it really sits on screen: inside the app window, clear of the
 * top chrome. Mac2 activates a control by CLICKING ITS COORDINATES, so a control
 * placed under the window's top margin would be scrolled first and the reset
 * path would no longer be the plain find-then-click this test pins.
 */
const LAUNCHER_RECT = { x: 620, y: 430, width: 200, height: 44 } as const;

const LAUNCHER = {
  elementId: 'reset-launcher',
  async scrollIntoView() {},
  async execute(_script: unknown, question?: unknown) {
    if (isPointerAimQuestion(question)) return UNOBSTRUCTED_AIM;
    return JSON.stringify(LAUNCHER_RECT);
  },
} as const;

const STORAGE_RESET_STATUS = {
  elementId: 'storage-reset-status',
  async getAttribute(name: string) {
    assert.equal(name, 'value');
    return JSON.stringify({
      state: 'ready',
      indexedDbDatabases: 3,
      cacheStorageEntries: 2,
    });
  },
} as const;

/**
 * A browser that records an ordered log of the driver operations a session
 * primitive emits. It answers the accessible-name lookup + control click that
 * `reset` performs so the whole visible-launcher path is observable per target.
 */
function installSessionBrowser(currentUrl = 'http://localhost:5173/'): {
  readonly log: string[];
  readonly executedFunctionArgs: unknown[][];
} {
  const log: string[] = [];
  const executedFunctionArgs: unknown[][] = [];
  let currentWindow = 'window-1';
  let nextWindow = 2;
  _setGlobal(
    'browser',
    {
      isBidi: true,
      sessionId: 'webdriver-session-1',
      async url(path: string) {
        log.push(`url:${path}`);
      },
      async getUrl() {
        log.push('getUrl');
        return currentUrl;
      },
      async getWindowHandle() {
        log.push('getWindowHandle');
        return currentWindow;
      },
      async newWindow(url: string) {
        currentWindow = `window-${nextWindow}`;
        nextWindow += 1;
        log.push(`newWindow:${url}`);
        return { handle: currentWindow, type: 'tab' };
      },
      async switchToWindow(id: string) {
        currentWindow = id;
        log.push(`switchToWindow:${id}`);
      },
      async closeWindow() {
        log.push(`closeWindow:${currentWindow}`);
      },
      async refresh() {
        log.push('refresh');
      },
      async reloadSession() {
        log.push('reloadSession');
      },
      async crystalGetNativeRuntimeIdentity() {
        log.push('runtimeIdentity');
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'runtime_identity',
          bootId: 'boot-1',
        };
      },
      async crystalReloadMainWebview() {
        log.push('reloadMainWebview');
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'reload_main_webview',
        };
      },
      async deleteSession() {
        log.push('deleteSession');
      },
      async waitUntil(condition: () => Promise<boolean>) {
        log.push('waitUntil');
        assert.equal(await condition(), true);
        return true;
      },
      $$(selector: string) {
        log.push(`$$:${selector}`);
        return Promise.resolve([
          selector.includes('E2E application storage reset status')
            ? STORAGE_RESET_STATUS
            : LAUNCHER,
        ]);
      },
      async getElementRect(elementId: string) {
        log.push(`getElementRect:${elementId}`);
        return LAUNCHER_RECT;
      },
      async getWindowRect() {
        log.push("getWindowRect");
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async performActions() {
        log.push("performActions");
      },
      async releaseActions() {
        log.push("releaseActions");
      },
      async browsingContextGetTree() {
        log.push('browsingContextGetTree');
        return { contexts: [{ context: 'top-level-context' }] };
      },
      async inputPerformActions() {
        log.push('inputPerformActions');
      },
      async inputReleaseActions() {
        log.push('inputReleaseActions');
      },
      // The log records NAMED commands. Bringing a control into view travels
      // the same channel as a FUNCTION — it asks the document to scroll rather
      // than firing a wheel — and is not a command this log is about.
      async execute(
        script: string | ((...args: never[]) => unknown),
        ...args: unknown[]
      ) {
        if (typeof script === 'function') {
          executedFunctionArgs.push(args);
          return undefined;
        }
        log.push(`execute:${script}`);
        return undefined;
      },
    },
    false,
  );
  return { log, executedFunctionArgs };
}

test('web session launch/reload/close use the SPA entry point without replacing the session', async () => {
  const { log, executedFunctionArgs } = installSessionBrowser(
    'http://localhost:5173/editor/e2e-workspace',
  );
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.launch();
  await session.reloadCurrentSession();
  await session.close();

  assert.deepEqual(log, [
    'url:/',
    'getUrl',
    'url:/',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
    'deleteSession',
  ]);
  assert.deepEqual(executedFunctionArgs, [['/editor/e2e-workspace']]);
});

test('Mac2 launch relaunches, but current-session reload preserves driver and native boot', async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.launch();
  await session.reloadCurrentSession();
  await session.close();

  assert.deepEqual(log, [
    'reloadSession',
    'runtimeIdentity',
    'reloadMainWebview',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E reset status'",
    'runtimeIdentity',
    'deleteSession',
  ]);
});

test('embedded current-session reload also preserves driver and native boot', async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    noopPointerInput(),
  );

  await session.reloadCurrentSession();

  assert.deepEqual(log, [
    'runtimeIdentity',
    'reloadMainWebview',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
    'runtimeIdentity',
  ]);
});

test('workspace preparation navigates web while preserving the native driver session', async () => {
  const { log } = installSessionBrowser();

  await prepareWorkspacePicker(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  await prepareWorkspacePicker(MACOS_TARGET, MACOS_MAC2_PROFILE);

  assert.deepEqual(log, ['url:/']);
});

test('application recovery navigates web and relaunches both native profiles', async () => {
  const { log } = installSessionBrowser();

  await recoverApplicationSurface(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  await recoverApplicationSurface(MACOS_TARGET, MACOS_MAC2_PROFILE);
  await recoverApplicationSurface(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);

  assert.deepEqual(log, [
    'url:/',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
    'reloadSession',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E reset status'",
    'reloadSession',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
  ]);
});

test('web fresh session replaces the old tab with a new sessionStorage context', async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.startFresh();

  assert.deepEqual(log, [
    'getWindowHandle',
    'getUrl',
    'newWindow:http://localhost:5173/',
    'getWindowHandle',
    'switchToWindow:window-1',
    'closeWindow:window-1',
    'switchToWindow:window-2',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
  ]);
});

test('web session contexts can open, select, and close an independent tab', async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  assert.equal(await session.contexts.current(), 'window-1');
  assert.equal(await session.contexts.openIndependent(), 'window-2');
  await session.contexts.switchTo('window-1');
  await session.contexts.closeCurrent();

  assert.deepEqual(log, [
    'getWindowHandle',
    'getUrl',
    'newWindow:http://localhost:5173/',
    'getWindowHandle',
    'switchToWindow:window-1',
    'closeWindow:window-1',
  ]);
});

test('native fresh session replaces the driver session and waits for the relaunched app', async () => {
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.startFresh();

  assert.deepEqual(log, [
    'reloadSession',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E reset status'",
  ]);
});

test('web reset restarts to the picker then rebuilds the workspace through its visible BiDi launcher', async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.reset();

  assert.deepEqual(log, [
    'url:/',
    'waitUntil',
    `$$:${webNameSelector('Clear E2E application storage')}`,
    'browsingContextGetTree',
    'inputPerformActions',
    'inputReleaseActions',
    'waitUntil',
    `$$:${webNameSelector('E2E application storage reset status')}`,
    'getWindowHandle',
    'getUrl',
    'newWindow:http://localhost:5173/',
    'getWindowHandle',
    'switchToWindow:window-1',
    'closeWindow:window-1',
    'switchToWindow:window-2',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
    'waitUntil',
    `$$:${webNameSelector('Open E2E workspace')}`,
    'browsingContextGetTree',
    'inputPerformActions',
    'inputReleaseActions',
    'waitUntil',
    `$$:${webNameSelector('E2E reset status')}`,
  ]);
});

test('native reset relaunches then clicks the visible launcher via the Mac2 command', async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.reset();

  assert.deepEqual(log, [
    'reloadSession',
    'waitUntil',
    "$$:-ios predicate string:title == 'Clear E2E application storage'",
    'execute:macos: click',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E application storage reset status'",
    'reloadSession',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E reset status'",
    'waitUntil',
    "$$:-ios predicate string:title == 'Open E2E workspace'",
    'execute:macos: click',
    'waitUntil',
    "$$:-ios predicate string:title == 'E2E reset status'",
  ]);
});

test('embedded reset clears persisted state, replaces the app context, and uses visible controls', async () => {
  clearActionTrace();
  const { log } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    noopPointerInput(),
  );

  await session.reset();

  assert.ok(log.includes('reloadSession'));
  assert.ok(!log.some((entry) => entry.startsWith('url:')));
  assert.ok(
    log.includes(`$$:${webNameSelector('Clear E2E application storage')}`),
  );
  assert.ok(log.includes(`$$:${webNameSelector('Open E2E workspace')}`));
});
