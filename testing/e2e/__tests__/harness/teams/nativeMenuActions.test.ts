import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { waitForUniqueByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import { MACOS_TARGET } from '../../../harness/core/runtime/target.ts';
import { MACOS_MAC2_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';

function installAccountMenu(duplicate = false) {
  const element = (elementId: string, elementType: string) => ({
    elementId,
    async getAttribute(name: string) {
      assert.equal(name, 'elementType');
      return elementType;
    },
    async getTagName() {
      throw new Error('Mac2 name is the identifier, not a control type');
    },
  });
  const popup = element('actual-account-menu-popup', '14');
  const landmark = element('same-name-unactionable-group', '3');
  _setGlobal(
    'browser',
    {
      $$() {
        return {
          getElements: async () => [
            landmark,
            popup,
            ...(duplicate ? [element('second-account-menu-popup', '14')] : []),
          ],
        };
      },
      async waitUntil(check: () => Promise<boolean>) {
        if (!(await check()))
          throw new Error('Account menu action was not materialized');
      },
    },
    false,
  );
  return popup;
}

test('Mac2 Account menu resolves its actual popup button while refusing a same-named landmark', async () => {
  const expected = installAccountMenu();
  const actual = await waitForUniqueByAccessibleName(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    'Account menu',
    {
      roles: ['button', 'menuitem'],
    },
  );
  assert.equal(actual, expected);
});

test('Mac2 Account menu still fails closed for two actual popup actions', async () => {
  installAccountMenu(true);
  await assert.rejects(
    waitForUniqueByAccessibleName(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      'Account menu',
      {
        roles: ['button', 'menuitem'],
      },
    ),
    /found 2/,
  );
});
