import { afterEach, expect, it, vi } from 'vitest';
import { navigateEditorLink } from '@/features/editor/core/browser/editorLinkNavigation';

afterEach(() => document.body.replaceChildren());

function setup() {
  const anchor = document.createElement('a');
  anchor.href = 'https://example.com/preview';
  anchor.target = '_blank';
  const nested = document.createElement('span');
  anchor.append(nested);
  document.body.append(anchor);
  const event = () => ({
    target: nested,
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
  });
  const navigation = {
    openInternal: vi.fn(() => true),
    openExternal: vi.fn(async () => undefined),
  };
  return { anchor, event, navigation };
}

it('opens an ordinary web link in Crystal even when Markdown requests a new window', async () => {
  const { event, navigation } = setup();
  const click = event();
  await navigateEditorLink(click, navigation);
  expect(click.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openInternal).toHaveBeenCalledExactlyOnceWith(
    'https://example.com/preview',
  );
  expect(navigation.openExternal).not.toHaveBeenCalled();
});

it('opens explicitly external, Command-clicked and Ctrl-clicked links in the system browser', async () => {
  const { anchor, event, navigation } = setup();
  anchor.href = 'https://claude.ai/settings/usage';
  anchor.dataset.linkTarget = 'external';
  const externalClick = event();
  await navigateEditorLink(externalClick, navigation);
  expect(externalClick.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openExternal).toHaveBeenCalledExactlyOnceWith(
    'https://claude.ai/settings/usage',
  );

  delete anchor.dataset.linkTarget;
  for (const [modifier, url] of [
    ['metaKey', 'https://example.com/mac'],
    ['ctrlKey', 'https://example.com/windows'],
  ] as const) {
    anchor.href = url;
    const modifiedClick = { ...event(), [modifier]: true };
    await navigateEditorLink(modifiedClick, navigation);
    expect(modifiedClick.preventDefault, modifier).toHaveBeenCalledOnce();
    expect(navigation.openExternal, modifier).toHaveBeenLastCalledWith(url);
  }
  expect(navigation.openExternal).toHaveBeenCalledTimes(3);
  expect(navigation.openInternal).not.toHaveBeenCalled();
});

it('leaves internal routes, non-web destinations, downloads and handled clicks alone', async () => {
  const { anchor, event, navigation } = setup();
  for (const href of [
    '/editor/doc',
    '#heading',
    'mailto:hello@example.com',
    'file:///tmp/a',
    'javascript:alert(1)',
  ]) {
    anchor.href = href;
    const click = event();
    await navigateEditorLink(click, navigation);
    expect(click.preventDefault, href).not.toHaveBeenCalled();
  }

  anchor.href = 'https://example.com/preview';
  anchor.download = 'report';
  const downloadClick = event();
  await navigateEditorLink(downloadClick, navigation);
  expect(downloadClick.preventDefault).not.toHaveBeenCalled();

  anchor.removeAttribute('download');
  const handledClick = { ...event(), defaultPrevented: true };
  await navigateEditorLink(handledClick, navigation);
  expect(handledClick.preventDefault).not.toHaveBeenCalled();
  expect(navigation.openInternal).not.toHaveBeenCalled();
  expect(navigation.openExternal).not.toHaveBeenCalled();
});

it('reports a failed browser action instead of navigating the editor document', async () => {
  const { event, navigation } = setup();
  const click = event();
  navigation.openInternal.mockReturnValue(false);
  await expect(navigateEditorLink(click, navigation)).rejects.toThrow(
    'unavailable',
  );
  expect(click.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openExternal).not.toHaveBeenCalled();
});
