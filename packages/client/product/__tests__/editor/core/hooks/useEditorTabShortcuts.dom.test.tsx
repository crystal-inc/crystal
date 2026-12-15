import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabShortcuts } from '@/features/editor/core/hooks/useEditorTabShortcuts';

afterEach(cleanup);

function Shortcuts({ select }: { select: (number: number) => boolean }) {
  useEditorTabShortcuts(select);
  return null;
}

function renderShortcuts(selects = true) {
  const select = vi.fn(() => selects);
  render(
    <EditorTabsProvider ownerId='tab-shortcuts-test'>
      <Shortcuts select={select} />
    </EditorTabsProvider>,
  );
  return { select };
}

function press(init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', {
    cancelable: true,
    bubbles: true,
    ...init,
  });
  window.dispatchEvent(event);
  return event;
}

it('selects tab N on ⌘N and claims the key only when a tab was selected', () => {
  const { select } = renderShortcuts();
  expect(press({ key: '3', metaKey: true }).defaultPrevented).toBe(true);
  expect(select).toHaveBeenCalledWith(3);

  cleanup();
  const { select: missing } = renderShortcuts(false);
  expect(press({ key: '9', metaKey: true }).defaultPrevented).toBe(false);
  expect(missing).toHaveBeenCalledWith(9);
});

it('keeps ⌘W from closing the window without selecting anything', () => {
  const { select } = renderShortcuts();
  expect(press({ key: 'w', metaKey: true }).defaultPrevented).toBe(true);
  expect(select).not.toHaveBeenCalled();
});

it('leaves chorded, repeated and unmodified digits alone', async () => {
  const { select } = renderShortcuts();
  const user = userEvent.setup();
  await user.keyboard('{Shift>}{Meta>}2{/Meta}{/Shift}');
  await user.keyboard('{Alt>}{Meta>}2{/Meta}{/Alt}');
  await user.keyboard('{Control>}{Meta>}2{/Meta}{/Control}');
  await user.keyboard('2');
  press({ key: '2', metaKey: true, repeat: true });
  expect(select).not.toHaveBeenCalled();
});
