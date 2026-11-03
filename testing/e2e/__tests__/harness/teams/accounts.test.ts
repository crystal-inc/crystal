import { _setGlobal } from '@wdio/globals';
import { teamsUi } from '../../../harness/teams/catalog.ts';
import {
  createTeamsOwner,
  finishE2EOnboarding,
  finishNativeTeamsOnboarding,
  nativeTeamsVisible,
} from '../../../harness/teams/accounts.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
  configureTarget,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  configureAutomationProfile,
} from '../../../harness/core/runtime/automationProfile.ts';
import { configureExecution } from '../../../harness/core/runtime/execution.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../../../config/executionProfile.ts';
import { resolveWebE2EServer } from '../../../config/webServer.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { blockTeamsHandoffScripts } from '../../../harness/teams/catalog.ts';
import { messageLinkForPath } from '../../../services/authStack/mailpit.ts';

test('confirmation uses the single actual delivered link including its token', () => {
  assert.equal(
    messageLinkForPath(
      'Open https://localhost/auth/confirm?token=actual',
      '/auth/confirm',
    ).searchParams.get('token'),
    'actual',
  );
});
test('ambiguous mailed confirmation and unrelated invitation links fail closed', () => {
  assert.throws(() =>
    messageLinkForPath(
      'https://localhost/auth/confirm?token=a https://localhost/auth/confirm?token=b',
      '/auth/confirm',
    ),
  );
  assert.throws(() =>
    messageLinkForPath('https://localhost/elsewhere?token=a', '/invitation'),
  );
});

test('handoff transport tightens every existing script directive and preserves duplicate cookies and other policy', () => {
  const cookie = {
    name: 'Set-Cookie',
    value: { type: 'string' as const, value: 'opaque-a=fixture; HttpOnly' },
  };
  const second = {
    name: 'Set-Cookie',
    value: { type: 'string' as const, value: 'opaque-b=fixture; HttpOnly' },
  };
  const unrelated = {
    name: 'Referrer-Policy',
    value: { type: 'string' as const, value: 'no-referrer' },
  };
  const result = blockTeamsHandoffScripts([
    cookie,
    second,
    unrelated,
    {
      name: 'Content-Security-Policy',
      value: {
        type: 'string',
        value:
          "default-src 'none'; script-src 'nonce-own'; style-src 'unsafe-inline'; script-src-elem 'nonce-own'; frame-ancestors 'none'",
      },
    },
  ]);
  assert.equal(result[0], cookie);
  assert.equal(result[1], second);
  assert.equal(result[2], unrelated);
  assert.equal(
    result[3]?.value.value,
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; script-src-elem 'none'; frame-ancestors 'none'",
  );
  assert.throws(() => blockTeamsHandoffScripts([cookie]));
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy',
        value: { type: 'string', value: "script-src-attr 'none'" },
      },
    ]),
  );
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy-Report-Only',
        value: { type: 'string', value: "script-src 'none'" },
      },
    ]),
  );
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy',
        value: { type: 'base64', value: 'opaque' },
      },
    ]),
  );
});

function nativeLinkFixture(
  profile:
    | typeof MACOS_EMBEDDED_PROFILE
    | typeof MACOS_MAC2_PROFILE = MACOS_EMBEDDED_PROFILE,
  commit: (path: string) => string = (path) => path,
) {
  configureTarget(MACOS_TARGET);
  configureAutomationProfile(MACOS_TARGET, profile);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(MACOS_TARGET, profile, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  const calls: unknown[] = [];
  let committedRoute = '';
  _setGlobal(
    'browser',
    {
      async execute(_script: unknown, path: string) {
        calls.push(['route', path]);
        committedRoute = commit(path);
      },
      $(selector: string) {
        assert.equal(selector, '[aria-label="E2E committed route"]');
        return { getValue: async () => committedRoute };
      },
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), true);
      },
      async url(url: string) {
        calls.push(['full-navigation', url]);
      },
    },
    false,
  );
  return calls;
}

test('mailed and shared native links retain packaged app and their exact path/query/fragment', async () => {
  const calls = nativeLinkFixture();
  const base = resolveWebE2EServer().baseUrl;
  for (const path of [
    '/auth/confirm?token=actual%2Bvalue',
    '/editor/file?linkId=grant#selected',
  ])
    await teamsUi().openLink(`${base}${path}`);
  assert.deepEqual(calls, [
    ['route', '/auth/confirm?token=actual%2Bvalue'],
    ['route', '/editor/file?linkId=grant#selected'],
  ]);
});
test('native shared aliases wait for the canonical route of the exact resource and link authority', async () => {
  for (const [alias, canonical] of [
    ['/workspace/file-id?linkId=grant', '/editor/file-id?linkId=grant'],
    ['/project/project-id?linkId=grant', '/projects/project-id?linkId=grant'],
  ]) {
    const calls = nativeLinkFixture(MACOS_EMBEDDED_PROFILE, () => canonical!);
    await teamsUi().openLink(`${resolveWebE2EServer().baseUrl}${alias}`);
    assert.deepEqual(calls, [['route', alias]]);
  }
});
test('native shared route commit refuses another resource, authority or missing link', async () => {
  for (const committed of [
    '/editor/other-file?linkId=grant',
    '/editor/file-id?linkId=other-grant',
    '/editor/file-id',
    '/',
  ]) {
    nativeLinkFixture(MACOS_EMBEDDED_PROFILE, () => committed);
    await assert.rejects(
      teamsUi().openLink(
        `${resolveWebE2EServer().baseUrl}/workspace/file-id?linkId=grant`,
      ),
    );
  }
});
test('native link setup rejects an unrelated origin without navigation', async () => {
  const calls = nativeLinkFixture();
  await assert.rejects(
    teamsUi().openLink('https://example.invalid/auth/confirm?token=opaque'),
    /paired web app/,
  );
  assert.deepEqual(calls, []);
});

function tabTransferFixture(kind: 'transient' | 'outside' | 'permanent') {
  configureTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  const guard = {
    hasAttribute: (name: string) => name === 'data-floating-ui-focus-guard',
  };
  const body = { hasAttribute: () => false };
  const inside = { hasAttribute: () => false };
  const dom = { activeElement: kind === 'outside' ? body : guard };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: dom,
  });
  const keys: string[] = [];
  let polls = 0;
  _setGlobal(
    'browser',
    {
      async keys(key: string) {
        keys.push(key);
      },
      async execute(read: () => unknown) {
        return read();
      },
      async waitUntil(
        read: () => Promise<boolean>,
        options: { timeout: number; timeoutMsg: string },
      ) {
        assert.equal(options.timeout, 30_000);
        for (let attempt = 0; attempt < 3; attempt++) {
          polls++;
          if (await read()) return;
          if (kind === 'transient') dom.activeElement = inside;
        }
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
  return {
    keys,
    polls: () => polls,
    owner: () => (dom.activeElement === inside ? 'Invite to resource' : null),
    restore() {
      if (previous) Object.defineProperty(globalThis, 'document', previous);
      else Reflect.deleteProperty(globalThis, 'document');
    },
  };
}

test('Tab waits only for an observed focus guard to retire, in either direction', async () => {
  for (const key of ['Tab', 'Shift+Tab']) {
    const f = tabTransferFixture('transient');
    try {
      await teamsUi().press(key);
      assert.deepEqual(f.keys, [key]);
      assert.equal(f.polls(), 2);
      assert.equal(f.owner(), 'Invite to resource');
    } finally {
      f.restore();
    }
  }
});

test('real outside focus is returned immediately and the original dialog owner assertion still fails', async () => {
  const f = tabTransferFixture('outside');
  try {
    await teamsUi().press('Tab');
    assert.equal(f.polls(), 1);
    assert.throws(() => assert.equal(f.owner(), 'Invite to resource'));
    await teamsUi().press('Escape');
    assert.equal(f.polls(), 1);
    assert.deepEqual(f.keys, ['Tab', 'Escape']);
  } finally {
    f.restore();
  }
});

test('a permanently focused guard fails the bounded transfer wait', async () => {
  const f = tabTransferFixture('permanent');
  try {
    await assert.rejects(teamsUi().press('Tab'), /focus guard did not retire/);
    assert.equal(f.polls(), 3);
    assert.equal(f.owner(), null);
    assert.deepEqual(f.keys, ['Tab']);
  } finally {
    f.restore();
  }
});

test('owner registration waits for visible signed-out state before requesting an auth route', async () => {
  configureTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  let signingOut = false;
  let signedOut = false;
  let committedRoute = '/';
  const registrationReached = new Error('registration reached after sign-out');
  _setGlobal(
    'browser',
    {
      getWindowHandle: async () => 'primary',
      switchToWindow: async () => undefined,
      browsingContextActivate: async () => undefined,
      async execute(_script: unknown, path?: string) {
        if (path === undefined)
          return {
            kind: 'onboarding-state',
            dashboard: !signingOut,
            question: null,
            skipReady: false,
            skipNeedsScroll: false,
          };
        if (path === '/auth/sign-up') {
          // The actual AuthBoundary redirects auth routes while the old session
          // is still authenticated. Sign-out finishes asynchronously after click.
          if (signedOut) throw registrationReached;
          committedRoute = '/';
        } else committedRoute = path;
      },
      $$(selector: string) {
        assert.equal(selector, "//*[@aria-label='Welcome to Crystal']");
        return {
          getElements: async () => [
            {
              isDisplayed: async () => {
                assert.equal(signingOut, true);
                signedOut = true;
                return true;
              },
            },
          ],
        };
      },
      $(selector: string) {
        const element = {
          getValue: async () => committedRoute,
          getAttribute: async () => null,
          waitForDisplayed: async () => undefined,
          waitForEnabled: async () => undefined,
          getElement: async () => element,
          async click() {
            if (selector.includes('Sign out')) signingOut = true;
          },
          async isDisplayed() {
            if (selector.includes('Welcome to Crystal')) {
              if (signingOut) signedOut = true;
              return signedOut;
            }
            return selector.includes('Dashboard navigation') && !signingOut;
          },
        };
        return element;
      },
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), true, 'requested route must commit');
      },
    },
    false,
  );
  await assert.rejects(
    createTeamsOwner({ email: 'fixture@crystal.test', password: 'fixture' }),
    (error: unknown) => error === registrationReached,
  );
  assert.equal(signedOut, true);
});

test('native Teams visibility observes landmarks and buttons without requiring a form value', async () => {
  for (const profile of [MACOS_EMBEDDED_PROFILE, MACOS_MAC2_PROFILE]) {
    nativeLinkFixture(profile);
    for (const name of [
      'Dashboard navigation',
      'Get started with Crystal',
      'Go to dashboard',
    ]) {
      _setGlobal(
        'browser',
        {
          $$(selector: string) {
            assert.ok(selector.includes(name));
            return {
              getElements: async () => [{ isDisplayed: async () => true }],
            };
          },
        },
        false,
      );
      assert.equal(await nativeTeamsVisible(name), true);
    }
    _setGlobal(
      'browser',
      {
        $$: () => ({
          getElements: async () => [{ isDisplayed: async () => false }],
        }),
      },
      false,
    );
    assert.equal(await nativeTeamsVisible('Dashboard navigation'), false);
    _setGlobal(
      'browser',
      {
        $$: () => ({ getElements: async () => [] }),
      },
      false,
    );
    assert.equal(await nativeTeamsVisible('Dashboard navigation'), false);
  }
});

test('click waits for a focusable aria-disabled action to become available before its sole activation', async () => {
  configureTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  let unavailable = true;
  let clicks = 0;
  let observations = 0;
  const element = {
    waitForDisplayed: async () => undefined,
    waitForEnabled: async () => undefined,
    getAttribute: async (name: string) => {
      assert.equal(name, 'aria-disabled');
      observations++;
      return unavailable ? 'true' : null;
    },
    getElement: async () => element,
    click: async () => {
      assert.equal(unavailable, false);
      clicks++;
    },
  };
  _setGlobal(
    'browser',
    {
      $: () => element,
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), false);
        assert.equal(clicks, 0);
        unavailable = false;
        assert.equal(await check(), true);
      },
    },
    false,
  );
  await teamsUi().click('Invite by email');
  assert.equal(observations, 2);
  assert.equal(clicks, 1);
});

test('document onboarding explicitly scrolls offscreen Skip and waits through final question retirement', async () => {
  configureTarget(WEB_TARGET);
  configureAutomationProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(WEB_TARGET, WEB_CHROMIUM_PROFILE, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  let phase: 'question' | 'retiring' | 'dashboard' = 'question';
  let clicks = 0;
  let offscreen = true;
  let scrolls = 0;
  const skip = {
    async waitForEnabled() {
      assert.equal(
        phase,
        'question',
        'Skip must not be looked up after its question retires',
      );
    },
    async scrollIntoView() {
      assert.equal(phase, 'question');
      offscreen = false;
      scrolls++;
    },
    async getElement() {
      return skip;
    },
    async click() {
      clicks++;
      phase = 'retiring';
    },
  };
  _setGlobal(
    'browser',
    {
      $(selector: string) {
        if (selector.includes('Dashboard navigation'))
          return { isDisplayed: async () => phase === 'dashboard' };
        if (
          selector.includes('Get started with Crystal') &&
          !selector.includes('Skip')
        )
          return { isDisplayed: async () => phase === 'question' };
        if (selector.includes('Onboarding progress'))
          return {
            getAttribute: async () =>
              phase === 'question' ? 'Question 5: What will you create?' : null,
          };
        assert.ok(selector.includes('Skip'));
        return skip;
      },
      async execute() {
        return {
          kind: 'onboarding-state',
          dashboard: phase === 'dashboard',
          question:
            phase === 'question' ? 'Question 5: What will you create?' : null,
          skipReady: phase === 'question' && !offscreen,
          skipNeedsScroll: phase === 'question' && offscreen,
        };
      },
      async waitUntil(check: () => Promise<boolean>) {
        if (await check()) return;
        assert.equal(phase, 'retiring');
        phase = 'dashboard';
        assert.equal(await check(), true);
      },
    },
    false,
  );
  await finishE2EOnboarding();
  assert.equal(phase, 'dashboard');
  assert.equal(clicks, 1);
  assert.equal(scrolls, 1);
});

test('native onboarding reobserves terminal dashboard before looking up a retired Skip', async () => {
  nativeLinkFixture(MACOS_MAC2_PROFILE);
  let dashboard = false;
  let skipLookups = 0;
  _setGlobal(
    'browser',
    {
      $$(selector: string) {
        if (selector.includes('Dashboard navigation'))
          return {
            getElements: async () => [{ isDisplayed: async () => dashboard }],
          };
        if (selector.includes('Get started with Crystal'))
          return {
            getElements: async () => [{ isDisplayed: async () => !dashboard }],
          };
        if (selector.includes('Go to dashboard')) {
          // The final answer commits while the old questionnaire shell retires.
          dashboard = true;
          return { getElements: async () => [] };
        }
        assert.ok(selector.includes('Skip'));
        skipLookups++;
        throw new Error('Skip is not materialized after terminal dashboard');
      },
      $(selector: string) {
        assert.ok(selector.includes('Dashboard navigation'));
        return { isDisplayed: async () => dashboard };
      },
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), true);
      },
    },
    false,
  );
  await finishNativeTeamsOnboarding();
  assert.equal(dashboard, true);
  assert.equal(skipLookups, 0);
});

test('Mac2 explicitly scrolls offscreen Skip within onboarding before its physical clicks', async () => {
  nativeLinkFixture(MACOS_MAC2_PROFILE);
  let question = 1;
  let settling = true;
  let retiring = false;
  let clicks = 0;
  let ready = false;
  let offscreen = true;
  let scrolls = 0;
  const skip = {
    elementId: 'native-skip',
    isDisplayed: async () => true,
    getAttribute: async (name: string) => {
      assert.equal(name, 'elementType');
      return '9';
    },
  };
  _setGlobal(
    'browser',
    {
      $() {
        throw new Error('Mac2 cannot query DOM selectors');
      },
      $$(selector: string) {
        assert.ok(selector.startsWith('-ios predicate string:'));
        if (selector.includes('Get started with Crystal'))
          return {
            getElements: async () => [
              {
                isDisplayed: async () => question <= 2,
                $$(control: string) {
                  assert.ok(control.includes('Skip'));
                  return { getElements: async () => [skip] };
                },
              },
            ],
          };
        if (selector.includes('Skip')) {
          assert.equal(
            ready,
            true,
            'Skip is addressed only after layout and availability settle',
          );
          return { getElements: async () => [skip] };
        }
        return {
          getElements: async () => [
            {
              isDisplayed: async () =>
                selector.includes(
                  question > 2
                    ? 'Dashboard navigation'
                    : 'Get started with Crystal',
                ),
            },
          ],
        };
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, skip.elementId);
        return { x: 10, y: 600, width: 80, height: 30 };
      },
      async crystalScrollAccessibleControlIntoView(request: unknown) {
        assert.deepEqual(request, { controlName: 'Skip', x: 50, y: 615 });
        assert.equal(offscreen, true);
        assert.equal(clicks, 0);
        offscreen = false;
        scrolls++;
      },
      async crystalActivateMainWindow() {},
      async crystalObserveOnboardingState() {
        if (question > 2)
          return {
            kind: 'onboarding-state',
            dashboard: true,
            question: null,
            skipReady: false,
            skipNeedsScroll: false,
          };
        if (retiring) {
          retiring = false;
          settling = true;
          return {
            kind: 'onboarding-state',
            dashboard: false,
            question: null,
            skipReady: false,
            skipNeedsScroll: false,
          };
        }
        const settled = !settling;
        ready = settled && !offscreen;
        settling = false;
        return {
          kind: 'onboarding-state',
          dashboard: false,
          question: `Question ${question}: Question title`,
          skipReady: ready,
          skipNeedsScroll: settled && offscreen,
        };
      },
      async execute(script: unknown, args: { elementId: string }) {
        assert.equal(
          script,
          'macos: click',
          'Mac2 receives native commands, never page JavaScript',
        );
        assert.equal(args.elementId, skip.elementId);
        assert.equal(ready, true);
        clicks++;
        question++;
        retiring = true;
        ready = false;
      },
      async waitUntil(check: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 8; attempt++) if (await check()) return;
        assert.fail('Native questionnaire did not settle or advance');
      },
    },
    false,
  );
  await finishNativeTeamsOnboarding();
  assert.equal(clicks, 2);
  assert.equal(scrolls, 1);
  assert.equal(question, 3);
});
