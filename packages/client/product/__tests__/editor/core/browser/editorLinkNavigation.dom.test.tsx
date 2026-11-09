import { afterEach, expect, it, vi } from 'vitest';
import { navigateEditorLink } from '@/features/editor/core/browser/editorLinkNavigation';

afterEach(() => document.body.replaceChildren());
function setup(href = 'https://example.com/preview') {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.target = '_blank';
  const nested = document.createElement('span');
  anchor.append(nested);
  document.body.append(anchor);
  const event = {
    target: nested,
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
  };
  const navigation = {
    openInternal: vi.fn(() => true),
    openExternal: vi.fn(async () => undefined),
  };
  return { anchor, event, navigation };
}
it('opens an ordinary web link in Crystal even when Markdown requests a new window', async () => {
  const { event, navigation } = setup();
  await navigateEditorLink(event, navigation);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openInternal).toHaveBeenCalledExactlyOnceWith(
    'https://example.com/preview',
  );
  expect(navigation.openExternal).not.toHaveBeenCalled();
});
it('opens an explicitly external error link in the system browser', async () => {
  const { anchor, event, navigation } = setup('https://claude.ai/settings/usage');
  anchor.dataset.linkTarget = 'external';
  await navigateEditorLink(event, navigation);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openExternal).toHaveBeenCalledExactlyOnceWith('https://claude.ai/settings/usage');
  expect(navigation.openInternal).not.toHaveBeenCalled();
});
it.each(['metaKey', 'ctrlKey'] as const)(
  'opens modified %s clicks in the system browser',
  async (modifier) => {
    const { event, navigation } = setup();
    event[modifier] = true;
    await navigateEditorLink(event, navigation);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(navigation.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://example.com/preview',
    );
    expect(navigation.openInternal).not.toHaveBeenCalled();
  },
);
it.each([
  '/editor/doc',
  '#heading',
  'mailto:hello@example.com',
  'file:///tmp/a',
  'javascript:alert(1)',
])('preserves non-web or internal destination %s', async (href) => {
  const { event, navigation } = setup(href);
  await navigateEditorLink(event, navigation);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(navigation.openInternal).not.toHaveBeenCalled();
  expect(navigation.openExternal).not.toHaveBeenCalled();
});
it('preserves downloads and explicitly handled clicks', async () => {
  const { anchor, event, navigation } = setup();
  anchor.download = 'report';
  await navigateEditorLink(event, navigation);
  anchor.removeAttribute('download');
  event.defaultPrevented = true;
  await navigateEditorLink(event, navigation);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(navigation.openInternal).not.toHaveBeenCalled();
});
it('reports a failed browser action instead of navigating the editor document', async () => {
  const { event, navigation } = setup();
  navigation.openInternal.mockReturnValue(false);
  await expect(navigateEditorLink(event, navigation)).rejects.toThrow(
    'unavailable',
  );
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openExternal).not.toHaveBeenCalled();
});
