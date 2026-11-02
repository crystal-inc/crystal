import assert from 'node:assert/strict';
import test from 'node:test';
import { _setGlobal } from '@wdio/globals';
import { selectorForAccessibleName } from '../../../harness/core/accessibility/element.ts';
import {
  WEB_TARGET,
  MACOS_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  WEB_CHROMIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import { createPageActions } from '../../../harness/editor/pages.ts';
import { noopPointerInput } from '../core/input/_fakeInput.ts';

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} selects the page tab from the current Open views strip, ignoring same-named controls`, async () => {
    const native = profile.id === 'macos-mac2';
    let selectionReads = 0;
    let tagNameReads = 0;
    let clickedOnce = false;
    const page = {
      elementId: 'page-tab',
      async execute() {
        return { tag: 'button', role: 'tab', type: null };
      },
      async getTagName() {
        tagNameReads++;
        return native ? '' : 'button';
      },
      async getAttribute(name: string) {
        if (name === 'role') return native ? null : 'tab';
        if (name === 'elementType') return native ? '80' : null;
        if (name === 'aria-selected' || name === 'selected') {
          assert.equal(clickedOnce, true);
          return ++selectionReads >= 3 ? 'true' : 'false';
        }
        return null;
      },
    };
    const unrelated = {
      elementId: 'other-control',
      async execute() {
        return { tag: 'button', role: null, type: null };
      },
      async getTagName() {
        return native ? 'XCUIElementTypeButton' : 'button';
      },
      async getAttribute(name: string) {
        return name === 'elementType' && native ? '9' : null;
      },
    };
    const strip = {
      async $$(selector: string) {
        assert.equal(
          selector,
          selectorForAccessibleName(target, profile, 'Page 2'),
        );
        return [unrelated, page];
      },
    };
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          return selector ===
            selectorForAccessibleName(target, profile, 'Open views')
            ? [strip]
            : [];
        },
        async waitUntil(check: () => Promise<boolean>) {
          for (let attempt = 0; attempt < 4; attempt++)
            if (await check()) return;
          throw new Error('Current topbar tab was not found or selected');
        },
      },
      false,
    );
    const input = noopPointerInput();
    const clicked: unknown[] = [];
    input.clickControl = async (control) => {
      clicked.push(control);
      clickedOnce = true;
    };
    await createPageActions(target, profile, input).selectPage('Page 2');
    assert.deepEqual(clicked, [page]);
    assert.equal(
      tagNameReads,
      0,
      'Mac2 tag-name lookup is not its supported type API',
    );
    assert.equal(
      selectionReads,
      3,
      'waits for actual selected state without another click',
    );
  });
}

test('page selection rejects duplicate actual tabs without clicking or changing a page', async () => {
  const page = {
    async execute() {
      return { tag: 'button', role: 'tab', type: null };
    },
    async getTagName() {
      return 'button';
    },
    async getAttribute() {
      return 'tab';
    },
  };
  const strip = {
    async $$() {
      return [page, { ...page }];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$() {
        return [strip];
      },
      async waitUntil(check: () => Promise<boolean>) {
        assert.equal(await check(), true);
      },
    },
    false,
  );
  const input = noopPointerInput();
  let clicks = 0;
  input.clickControl = async () => {
    clicks++;
  };
  await assert.rejects(
    createPageActions(WEB_TARGET, WEB_CHROMIUM_PROFILE, input).selectPage(
      'Page 2',
    ),
    /found 2/,
  );
  assert.equal(clicks, 0);
});
