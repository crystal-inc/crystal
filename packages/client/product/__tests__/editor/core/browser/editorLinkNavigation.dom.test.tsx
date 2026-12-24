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
    openExternal: vi.fn(async () => undefined),
    openInApp: vi.fn(() => true),
  };
  return { anchor, event, navigation };
}

it('opens a web link inside the app, and outside it with Cmd or Ctrl held', async () => {
  const { anchor, event, navigation } = setup();
  const click = event();
  await navigateEditorLink(click, navigation);
  expect(click.preventDefault).toHaveBeenCalledOnce();
  expect(navigation.openInApp).toHaveBeenCalledExactlyOnceWith(
    'https://example.com/preview',
  );
  expect(navigation.openExternal).not.toHaveBeenCalled();

  anchor.removeAttribute('target');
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
  expect(navigation.openInApp).toHaveBeenCalledOnce();
});

it('opens a link outside where the app shows no page, or a modal would cover it', async () => {
  const { anchor, event, navigation } = setup();
  navigation.openInApp.mockReturnValueOnce(false);
  await navigateEditorLink(event(), navigation);
  expect(navigation.openExternal).toHaveBeenCalledOnce();

  const modal = document.createElement('div');
  modal.setAttribute('aria-modal', 'true');
  document.body.append(modal);
  modal.append(anchor);
  await navigateEditorLink(event(), navigation);
  expect(navigation.openExternal).toHaveBeenCalledTimes(2);
  expect(navigation.openInApp).toHaveBeenCalledOnce();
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
  expect(navigation.openExternal).not.toHaveBeenCalled();
  expect(navigation.openInApp).not.toHaveBeenCalled();
});

it('reports a failed system browser opening', async () => {
  const { event, navigation } = setup();
  const click = { ...event(), metaKey: true };
  navigation.openExternal.mockRejectedValueOnce(new Error('unavailable'));
  await expect(navigateEditorLink(click, navigation)).rejects.toThrow(
    'unavailable',
  );
  expect(click.preventDefault).toHaveBeenCalledOnce();
});
