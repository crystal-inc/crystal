import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { _setGlobal } from '@wdio/globals';
import {
  matchesAccessibleRole,
  waitForUniqueByAccessibleName,
  type AccessibleRole,
} from '../../../../harness/core/accessibility/element.ts';
import { MACOS_TARGET } from '../../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';

function fixture(options: { unrelatedScriptFailure?: boolean } = {}) {
  let queries = 0;
  let observations = 0;
  const javascriptFailure = new Error('A JavaScript exception occurred');
  function action(detached: boolean) {
    const node = {
      isConnected: !detached,
      tagName: 'BUTTON',
      getAttribute: () => null,
    };
    return {
      // The native tag request can complete before React retires this node;
      // the subsequent attribute request reports only localized WebKit text.
      getTagName: async () => 'button',
      getAttribute: async () => {
        if (detached || options.unrelatedScriptFailure) throw javascriptFailure;
        return null;
      },
      async execute(script: (...args: never[]) => unknown) {
        if (options.unrelatedScriptFailure) throw javascriptFailure;
        return runInNewContext(`(${script.toString()})(node)`, { node });
      },
    };
  }
  const retired = action(true);
  const current = action(false);
  _setGlobal(
    'browser',
    {
      $$: () => ({
        getElements: async () => [++queries === 1 ? retired : current],
      }),
      async waitUntil(check: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 2; attempt++) {
          observations++;
          if (await check()) return;
        }
        throw Error('Action never stabilized');
      },
    },
    false,
  );
  return {
    current,
    queries: () => queries,
    observations: () => observations,
    javascriptFailure,
  };
}

test('embedded action role observation re-resolves a proven detached element', async () => {
  const f = fixture();
  const control = await waitForUniqueByAccessibleName(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    'Account menu',
    { roles: ['button'] },
  );
  assert.equal(control, f.current);
  assert.equal(f.queries(), 2);
  assert.equal(f.observations(), 2);
});

test('embedded action role observation keeps unrelated JavaScript exceptions fatal', async () => {
  const f = fixture({ unrelatedScriptFailure: true });
  await assert.rejects(
    waitForUniqueByAccessibleName(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      'Account menu',
      { roles: ['button'] },
    ),
    (error: unknown) => error === f.javascriptFailure,
  );
  assert.equal(f.observations(), 1);
});

for (const [role, elementType] of [
  ['button', '9'],
  ['menuitem', '54'],
  ['tab', '80'],
] as const) {
  test(`Mac2 ${role} uses public elementType independently of its identifier`, async () => {
    const element = {
      getTagName: async () => {
        throw Error('Mac2 name endpoint returns identifier');
      },
      getAttribute: async (name: string) => {
        assert.equal(name, 'elementType');
        return elementType;
      },
    } as unknown as WebdriverIO.Element;
    assert.equal(
      await matchesAccessibleRole(MACOS_TARGET, MACOS_MAC2_PROFILE, element, [
        role,
      ]),
      true,
    );
    const different: AccessibleRole = role === 'button' ? 'tab' : 'button';
    assert.equal(
      await matchesAccessibleRole(MACOS_TARGET, MACOS_MAC2_PROFILE, element, [
        different,
      ]),
      false,
    );
  });
}
