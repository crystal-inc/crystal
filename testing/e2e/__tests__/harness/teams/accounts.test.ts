import { _setGlobal } from '@wdio/globals';
import { teamsUi } from '../../../harness/teams/catalog.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
  configureTarget,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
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

function nativeLinkFixture() {
  configureTarget(MACOS_TARGET);
  configureAutomationProfile(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);
  configureExecution(
    createExecutionContext(
      createTargetExecutionProfile(MACOS_TARGET, MACOS_EMBEDDED_PROFILE, {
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
        committedRoute = path;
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
