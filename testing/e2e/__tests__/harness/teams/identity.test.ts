import assert from 'node:assert/strict';
import type { ProductAccess } from '@repo/api-contracts/product-access';
import test, { type TestContext } from 'node:test';
import { _setGlobal } from '@wdio/globals';
import {
  grantConfirmedActorFull,
  switchE2EAccount,
} from '../../../harness/teams/accounts.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
  configureTarget,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
  configureAutomationProfile,
} from '../../../harness/core/runtime/automationProfile.ts';
import { configureExecution } from '../../../harness/core/runtime/execution.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../../../config/executionProfile.ts';
import {
  DISTRIBUTION_KEY_ENV,
  DISTRIBUTION_ORIGIN_ENV,
} from '../../../services/authStack/distributionControl.ts';
import { E2E_ACCOUNT_ENV } from '../../../config/e2eAccount.ts';

function actorFixture(
  t: TestContext,
  options: {
    native?: boolean;
    mailbox?: string;
    offline?: boolean;
    identityChanges?: boolean;
    loginUserId?: string;
    webSessionUserId?: string;
  } = {},
) {
  const native = options.native ?? true;
  const target = native ? MACOS_TARGET : WEB_TARGET;
  // These tests isolate identity/transport; physical input has its own adapter tests.
  const profile = native ? MACOS_MAC2_PROFILE : WEB_CHROMIUM_PROFILE;
  configureTarget(target);
  configureAutomationProfile(target, profile);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(target, profile, {
        deviceName: 'test',
        osVersion: 'test',
        execution: 'local',
      }),
    ),
  );
  const env = {
    [DISTRIBUTION_ORIGIN_ENV]: 'http://127.0.0.1:5555',
    [DISTRIBUTION_KEY_ENV]: 'a'.repeat(64),
    [E2E_ACCOUNT_ENV.apiOrigin]: 'http://127.0.0.1:3021',
    [E2E_ACCOUNT_ENV.email]: 'fixture@crystal.test',
    [E2E_ACCOUNT_ENV.password]: 'fixture',
    [E2E_ACCOUNT_ENV.mailpitApiOrigin]: 'http://127.0.0.1:5556',
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  let access: ProductAccess = {
    schemaVersion: 1,
    userId: 'confirmed-user',
    edition: 'free',
    revision: '42',
  };
  let pendingGrant: typeof access | undefined;
  let authenticated = true;
  let menuOpen = false;
  let nativeFetches = 0;
  const requests: {
    url: string;
    credentials?: RequestCredentials;
    body?: unknown;
  }[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body: unknown = init?.body
        ? JSON.parse(String(init.body))
        : undefined;
      requests.push({ url, credentials: init?.credentials, body });
      if (url.endsWith('/auth/session'))
        return Response.json({
          principal: {
            email: options.mailbox ?? 'actor@crystal.test',
            userId: options.webSessionUserId ?? access.userId,
          },
        });
      if (url.endsWith('/auth/product-access')) return Response.json(access);
      assert.equal(url, `${env[DISTRIBUTION_ORIGIN_ENV]}/access`);
      pendingGrant = { ...access, edition: 'pro', revision: '43' };
      return Response.json(pendingGrant);
    },
  );
  function element(selector: string) {
    const found = {
      waitForExist: async () => assert.equal(authenticated, true),
      waitForDisplayed: async () => undefined,
      waitForEnabled: async () => undefined,
      getElement: async () => found,
      getValue: async () =>
        JSON.stringify({
          access,
          userId: access.userId,
          edition: access.edition,
          offline: options.offline ?? false,
        }),
      getAttribute: async () => options.mailbox ?? 'actor@crystal.test',
      getText: async () => options.mailbox ?? 'actor@crystal.test',
      addValue: async () => undefined,
      async click() {
        if (selector.includes('Account menu')) menuOpen = true;
        if (selector.includes('Sign out')) {
          authenticated = false;
          menuOpen = false;
        }
        if (selector.includes('Sign in')) {
          authenticated = true;
          access = {
            ...access,
            userId: options.loginUserId ?? 'confirmed-user',
          };
        }
      },
      async isDisplayed() {
        if (selector.includes('Welcome to Crystal')) return !authenticated;
        if (selector.includes('Resource access')) return authenticated;
        if (
          selector.includes('Share') ||
          selector.includes('Dashboard navigation')
        )
          return false;
        return true;
      },
    };
    return found;
  }
  _setGlobal(
    'browser',
    {
      $: element,
      async crystalReadAccessibleControlValue(name: string) {
        assert.equal(name, 'E2E product access');
        assert.equal(authenticated, true);
        return {
          value: JSON.stringify({
            access,
            userId: access.userId,
            edition: access.edition,
            offline: options.offline ?? false,
          }),
        };
      },
      async crystalActivateAccessibleControl(request: {
        controlName: string;
        textInput: null;
      }) {
        assert.equal(request.controlName, 'Revalidate E2E product access');
        assert.equal(request.textInput, null);
        if (pendingGrant) access = pendingGrant;
      },
      $$(selector: string) {
        return {
          getElements: async () =>
            selector.includes('//p[@title]') && !menuOpen
              ? []
              : [element(selector)],
        };
      },
      async keys(key: string) {
        if (key === 'Escape') {
          menuOpen = false;
          if (options.identityChanges)
            access = { ...access, userId: 'different-user' };
        }
      },
      async execute(
        script: (...args: unknown[]) => unknown,
        ...args: unknown[]
      ) {
        if (String(script).includes('fetch(')) {
          if (native) {
            nativeFetches++;
            throw Error('Load failed');
          }
          return script(...args);
        }
        if (pendingGrant) access = pendingGrant;
      },
      async waitUntil(
        check: () => Promise<boolean>,
        settings?: { timeoutMsg?: string },
      ) {
        if (!(await check()))
          throw Error(settings?.timeoutMsg ?? 'Unsatisfied identity check');
      },
    },
    false,
  );
  return {
    requests,
    nativeFetches: () => nativeFetches,
    menuOpen: () => menuOpen,
  };
}

test('native grant verifies public mailbox and uses exact authenticated snapshot revision without cookie fetch', async (t) => {
  const fixture = actorFixture(t, { mailbox: 'ACTOR@crystal.test' });
  const granted = await grantConfirmedActorFull('actor@crystal.test');
  assert.deepEqual(granted, {
    schemaVersion: 1,
    userId: 'confirmed-user',
    edition: 'pro',
    revision: '43',
  });
  assert.deepEqual(
    fixture.requests.map((request) => request.body),
    [{ userId: 'confirmed-user', edition: 'pro', revision: '42' }],
  );
  assert.equal(fixture.nativeFetches(), 0);
  assert.equal(fixture.menuOpen(), false);
});

test('native grant refuses a different public mailbox before any operator write', async (t) => {
  const fixture = actorFixture(t, { mailbox: 'different@crystal.test' });
  await assert.rejects(
    grantConfirmedActorFull('actor@crystal.test'),
    /public Account menu/,
  );
  assert.deepEqual(fixture.requests, []);
});

test('native grant refuses identity changes between mailbox and snapshot observations', async (t) => {
  const fixture = actorFixture(t, { identityChanges: true });
  await assert.rejects(
    grantConfirmedActorFull('actor@crystal.test'),
    /account changed/,
  );
  assert.deepEqual(fixture.requests, []);
});

test('native grant refuses an offline identity even when its userId matches', async (t) => {
  const fixture = actorFixture(t, { offline: true });
  await assert.rejects(
    grantConfirmedActorFull('actor@crystal.test'),
    /verified online/,
  );
  assert.deepEqual(fixture.requests, []);
});

test('native switch accepts only the confirmed userId and retains a denied resource destination', async (t) => {
  const fixture = actorFixture(t);
  await switchE2EAccount({
    email: 'actor@crystal.test',
    password: 'fixture',
    userId: 'confirmed-user',
  });
  assert.deepEqual(fixture.requests, []);
  assert.equal(fixture.nativeFetches(), 0);
});

test('native switch refuses another authenticated user instead of accepting a resumed product surface', async (t) => {
  actorFixture(t, { loginUserId: 'different-user' });
  await assert.rejects(
    switchE2EAccount({
      email: 'actor@crystal.test',
      password: 'fixture',
      userId: 'confirmed-user',
    }),
    /Actual signed account/,
  );
});

test('web grant keeps cookie session verification and binds its userId to product access', async (t) => {
  const fixture = actorFixture(t, { native: false });
  await grantConfirmedActorFull('actor@crystal.test');
  assert.deepEqual(
    fixture.requests
      .slice(0, 2)
      .map(({ url, credentials }) => ({ url, credentials })),
    [
      { url: 'http://127.0.0.1:3021/auth/session', credentials: 'include' },
      {
        url: 'http://127.0.0.1:3021/auth/product-access',
        credentials: 'include',
      },
    ],
  );
});

test('web grant refuses access belonging to a different session userId', async (t) => {
  const fixture = actorFixture(t, {
    native: false,
    webSessionUserId: 'different-user',
  });
  await assert.rejects(
    grantConfirmedActorFull('actor@crystal.test'),
    /confirmed actor/,
  );
  assert.equal(
    fixture.requests.some((request) => request.url.endsWith('/access')),
    false,
  );
});

test('web switch verifies both mailbox and confirmed userId through its cookie session', async (t) => {
  const fixture = actorFixture(t, { native: false });
  await switchE2EAccount({
    email: 'actor@crystal.test',
    password: 'fixture',
    userId: 'confirmed-user',
  });
  assert.equal(fixture.requests[0]?.credentials, 'include');
});
