import { expect, it, vi } from 'vitest';
import { createExternalBrowserHost } from '../../src/host/externalBrowserHost';

it('lists OS destinations and opens exactly the selected opaque ID', async () => {
  const invoke = vi.fn(async () => [
    { id: 'com.apple.Safari', name: 'Safari' },
  ]);
  const host = createExternalBrowserHost(invoke);
  expect(await host.list('https://example.com')).toEqual([
    { id: 'com.apple.Safari', name: 'Safari' },
  ]);
  expect(invoke).toHaveBeenLastCalledWith('browser_list_external_apps', {
    url: 'https://example.com/',
  });
  await host.open('https://example.com', 'com.apple.Safari');
  expect(invoke).toHaveBeenLastCalledWith('browser_open_external_app', {
    url: 'https://example.com/',
    applicationId: 'com.apple.Safari',
  });
});
it.each(['file:///tmp/private', 'javascript:alert(1)'])(
  'rejects non-web destination %s before IPC',
  async (url) => {
    const invoke = vi.fn();
    const host = createExternalBrowserHost(invoke);
    await expect(host.list(url)).rejects.toThrow();
    await expect(host.open(url, 'safari')).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  },
);
it('rejects malformed native metadata and non-image icons', async () => {
  for (const value of [
    null,
    [{}],
    [{ id: 'x', name: 'X', icon: 'https://example.com/track' }],
  ]) {
    const host = createExternalBrowserHost(vi.fn(async () => value));
    await expect(host.list('https://example.com')).rejects.toThrow();
  }
});
it('preserves native launch failures for the card error state', async () => {
  const host = createExternalBrowserHost(
    vi.fn(async () => {
      throw new Error('This browser is no longer available');
    }),
  );
  await expect(host.open('https://example.com', 'removed')).rejects.toThrow(
    'no longer available',
  );
});
