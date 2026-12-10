import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { E2EResetFailedError } from '../../../../harness/core/lifecycle/reset.ts';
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
import {
  noopPointerInput,
  isPointerAimQuestion,
  unobstructedAim,
} from '../input/_fakeInput.ts';
import { WEB_CANVAS_ROOT_SELECTOR } from '../../../../harness/core/accessibility/canvasRoot.ts';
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
    if (isPointerAimQuestion(question)) return unobstructedAim(LAUNCHER_RECT);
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
type ReloadPhase =
  | 'before'
  | 'scheduled'
  | 'new-boot'
  | 'engine-published'
  | 'ready';

function installSessionBrowser(
  currentUrl = 'http://localhost:5173/',
  failedReloadReason?: string,
): {
  readonly log: string[];
  readonly executedFunctionArgs: unknown[][];
  readonly reload: { phase: ReloadPhase; readonly observations: ReloadPhase[] };
} {
  const log: string[] = [];
  const executedFunctionArgs: unknown[][] = [];
  const reload: { phase: ReloadPhase; readonly observations: ReloadPhase[] } = {
    phase: 'before',
    observations: [],
  };
  const resetStatus = {
    elementId: 'reset-status',
    async getAttribute(name: string) {
      assert.equal(name, 'value');
      reload.observations.push(reload.phase);
      if (
        failedReloadReason !== undefined &&
        !['before', 'scheduled'].includes(reload.phase)
      ) {
        return JSON.stringify({
          state: 'failed',
          generation: 1,
          bootId: 'js-after',
          engineId: 'canvas-engine-1',
          scenarioId: 'empty',
          viewport: { x: 0, y: 0, scale: 1 },
          sessionStorage: 'clear',
          timings: {},
          reason: failedReloadReason,
        });
      }
      return JSON.stringify({
        state: 'idle',
        generation: 0,
        bootId: ['before', 'scheduled'].includes(reload.phase)
          ? 'js-before'
          : 'js-after',
        engineId: reload.phase === 'new-boot' ? null : 'canvas-engine-1',
      });
    },
  };
  let navigatingReload = false;
  let currentWindow = 'window-1';
  let nextWindow = 2;
  const windows = ['window-1'];
  _setGlobal(
    'browser',
    {
      isBidi: true,
      sessionId: 'webdriver-session-1',
      async url(path: string) {
        log.push(`url:${path}`);
        if (navigatingReload) reload.phase = 'scheduled';
      },
      async getUrl() {
        log.push('getUrl');
        navigatingReload = true;
        return currentUrl;
      },
      async getWindowHandle() {
        log.push('getWindowHandle');
        return currentWindow;
      },
      async getWindowHandles() {
        log.push('getWindowHandles');
        return [...windows];
      },
      // WebdriverIO 10 over BiDi opens the context without switching to it.
      async newWindow(url: string) {
        const opened = `window-${nextWindow}`;
        nextWindow += 1;
        windows.push(opened);
        log.push(`newWindow:${url}`);
        return { contextId: opened };
      },
      async switchToWindow(id: string) {
        currentWindow = id;
        log.push(`switchToWindow:${id}`);
      },
      async closeWindow() {
        log.push(`closeWindow:${currentWindow}`);
        windows.splice(windows.indexOf(currentWindow), 1);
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
        reload.phase = 'scheduled';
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
        for (let attempt = 0; attempt < 8; attempt += 1) {
          if (await condition()) return true;
          if (reload.phase === 'scheduled') reload.phase = 'new-boot';
          else if (reload.phase === 'new-boot')
            reload.phase = 'engine-published';
          else if (reload.phase === 'engine-published') reload.phase = 'ready';
        }
        assert.fail(
          'Observable condition did not reach the fresh usable editor',
        );
      },
      $$(selector: string) {
        log.push(`$$:${selector}`);
        if (selector.includes('E2E reset status'))
          return Promise.resolve([resetStatus]);
        if (selector.includes('Canvas renderer:')) {
          return Promise.resolve(
            reload.phase === 'engine-published' ? [] : [LAUNCHER],
          );
        }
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
        log.push('getWindowRect');
        return { x: 0, y: 0, width: 1440, height: 900 };
      },
      async performActions() {
        log.push('performActions');
      },
      async releaseActions() {
        log.push('releaseActions');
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
  return { log, executedFunctionArgs, reload };
}

test('web session launch/reload/close use the SPA entry point without replacing the session', async () => {
  const { log, executedFunctionArgs, reload } = installSessionBrowser(
    'http://localhost:5173/editor/e2e-workspace',
  );
  const session = createSession(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    createInput(WEB_TARGET, WEB_CHROMIUM_PROFILE),
  );

  await session.launch();
  await session.reloadCurrentSession();
  assert.equal(
    reload.phase,
    'ready',
    'reload must await fresh JavaScript and renderer readiness',
  );
  await session.close();

  const status = `$$:${webNameSelector('E2E reset status')}`;
  const backend = `$$:${webNameSelector('Canvas renderer: WASM')}`;
  assert.deepEqual(reload.observations, [
    'before',
    'scheduled',
    'new-boot',
    'engine-published',
  ]);
  assert.deepEqual(log, [
    'url:/',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'getUrl',
    'url:/',
    'waitUntil',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    backend,
    backend,
    'waitUntil',
    `$$:${WEB_CANVAS_ROOT_SELECTOR}`,
    'deleteSession',
  ]);
  assert.deepEqual(executedFunctionArgs, [['/editor/e2e-workspace']]);
});

test('Mac2 launch relaunches, but current-session reload preserves driver and native boot', async () => {
  const { log, reload } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );

  await session.launch();
  await session.reloadCurrentSession();
  assert.equal(
    reload.phase,
    'ready',
    'scheduled reload ACK and an old reset status are not readiness',
  );
  await session.close();

  const status = "$$:-ios predicate string:title == 'E2E reset status'";
  const backend = "$$:-ios predicate string:title == 'Canvas renderer: Metal'";
  assert.deepEqual(reload.observations, [
    'before',
    'scheduled',
    'new-boot',
    'engine-published',
  ]);
  assert.deepEqual(log, [
    'reloadSession',
    'runtimeIdentity',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'reloadMainWebview',
    'waitUntil',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    backend,
    backend,
    'waitUntil',
    "$$:-ios predicate string:title == 'Canvas'",
    'runtimeIdentity',
    'deleteSession',
  ]);

  const failed = installSessionBrowser(
    'http://localhost:5173/',
    'no such element while applying the fresh reset',
  );
  const failedSession = createSession(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    createInput(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );
  await assert.rejects(
    failedSession.reloadCurrentSession(),
    (error: unknown) => {
      assert.ok(error instanceof E2EResetFailedError);
      assert.equal(
        error.status.reason,
        'no such element while applying the fresh reset',
      );
      return true;
    },
  );
  assert.deepEqual(failed.reload.observations, [
    'before',
    'scheduled',
    'new-boot',
  ]);
});

test('embedded current-session reload also preserves driver and native boot', async () => {
  const { log, reload } = installSessionBrowser();
  const session = createSession(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    noopPointerInput(),
  );

  await session.reloadCurrentSession();
  assert.equal(
    reload.phase,
    'ready',
    'a published engine still needs its ready renderer diagnostic',
  );

  const status = `$$:${webNameSelector('E2E reset status')}`;
  const backend = `$$:${webNameSelector('Canvas renderer: Metal')}`;
  assert.deepEqual(reload.observations, [
    'before',
    'scheduled',
    'new-boot',
    'engine-published',
  ]);
  assert.deepEqual(log, [
    'runtimeIdentity',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'reloadMainWebview',
    'waitUntil',
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    status,
    'waitUntil',
    backend,
    backend,
    'waitUntil',
    `$$:${WEB_CANVAS_ROOT_SELECTOR}`,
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
    'getWindowHandles',
    'newWindow:http://localhost:5173/',
    'getWindowHandles',
    'switchToWindow:window-2',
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
    'getWindowHandles',
    'newWindow:http://localhost:5173/',
    'getWindowHandles',
    'switchToWindow:window-2',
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
    'getWindowHandles',
    'newWindow:http://localhost:5173/',
    'getWindowHandles',
    'switchToWindow:window-2',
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
