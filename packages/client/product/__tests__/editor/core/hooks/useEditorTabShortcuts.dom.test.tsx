import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabShortcuts } from '@/features/editor/core/hooks/useEditorTabShortcuts';
import { requestCloseTab } from '@/features/editor/core/editor-tabs/tabShortcuts';

afterEach(cleanup);

function Shortcuts({
  select,
  closeActive,
  openSpace,
}: {
  select: (number: number) => boolean;
  closeActive: () => void;
  openSpace: () => void;
}) {
  useEditorTabShortcuts(select, closeActive, openSpace);
  return null;
}

function renderShortcuts() {
  const select = vi.fn(() => true);
  const closeActive = vi.fn();
  const openSpace = vi.fn();
  render(
    <EditorTabsProvider
      ownerId='tab-shortcuts-test'
      createBrowser={() => null}
      createCanvas={() => null}
    >
      <Shortcuts
        select={select}
        closeActive={closeActive}
        openSpace={openSpace}
      />
    </EditorTabsProvider>,
  );
  return { select, closeActive };
}

it('closes the active tab on ⌘W and keeps the key from the window menu', async () => {
  const { closeActive } = renderShortcuts();
  const pressed = new KeyboardEvent('keydown', {
    key: 'w',
    metaKey: true,
    cancelable: true,
    bubbles: true,
  });
  window.dispatchEvent(pressed);
  expect(closeActive).toHaveBeenCalledTimes(1);
  expect(pressed.defaultPrevented).toBe(true);
});

it('closes the active tab when a browser page reports ⌘W', () => {
  const { closeActive } = renderShortcuts();
  requestCloseTab();
  expect(closeActive).toHaveBeenCalledTimes(1);
});

it('leaves ⇧⌘W and plain W alone', async () => {
  const { closeActive } = renderShortcuts();
  const user = userEvent.setup();
  await user.keyboard('{Shift>}{Meta>}w{/Meta}{/Shift}');
  await user.keyboard('w');
  expect(closeActive).not.toHaveBeenCalled();
});
