import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../src/host/invokeCommand', () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
const stopTracking = vi.fn();
const trackWindowControlsVisibility = vi.fn(() => stopTracking);
vi.mock('../../src/host/windowControlsVisibility', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../src/host/windowControlsVisibility')
  >()),
  trackWindowControlsVisibility: (document: Document) =>
    trackWindowControlsVisibility(document),
}));

const { applyNativePlatformClass } =
  await import('../../src/host/nativePlatformClass');

afterEach(() => {
  document.documentElement.className = '';
  invoke.mockReset();
  stopTracking.mockReset();
  trackWindowControlsVisibility.mockClear();
});

describe('applyNativePlatformClass', () => {
  it('stamps the macOS class from the shell, not from the user agent', async () => {
    invoke.mockResolvedValue('macos');

    const cleanup = applyNativePlatformClass(document);
    await vi.waitFor(() =>
      expect(document.documentElement.classList.contains('native-macos')).toBe(
        true,
      ),
    );
    expect(invoke).toHaveBeenCalledWith('host_platform');

    expect(trackWindowControlsVisibility).toHaveBeenCalledWith(document);

    cleanup();
    expect(document.documentElement.classList.contains('native-macos')).toBe(
      false,
    );
    expect(stopTracking).toHaveBeenCalledTimes(1);
  });

  it.each(['windows', 'linux'])(
    'keeps no room for window controls in the titlebar on %s',
    async (platform) => {
      const root = document.documentElement;
      const cleanup = applyNativePlatformClass(document, platform);
      await vi.waitFor(() =>
        expect([...root.classList]).toEqual([
          'window-controls-hidden',
          `native-${platform}`,
        ]),
      );
      expect(trackWindowControlsVisibility).not.toHaveBeenCalled();

      cleanup();
      expect(root.className).toBe('');
    },
  );

  it('leaves iOS unstyled: it has no titlebar to clear', async () => {
    invoke.mockResolvedValue('ios');

    applyNativePlatformClass(document);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

    expect(document.documentElement.className).toBe('');
    expect(trackWindowControlsVisibility).not.toHaveBeenCalled();
  });

  it('stays neutral when there is no shell to ask', async () => {
    invoke.mockRejectedValue(new Error('command not found'));

    const cleanup = applyNativePlatformClass(document);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

    expect(document.documentElement.className).toBe('');
    expect(() => cleanup()).not.toThrow();
  });

  it('does not stamp the class after teardown wins the race', async () => {
    let resolvePlatform!: (value: string) => void;
    invoke.mockReturnValue(
      new Promise<string>((resolve) => {
        resolvePlatform = resolve;
      }),
    );

    const cleanup = applyNativePlatformClass(document);
    cleanup();
    resolvePlatform('macos');
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());

    expect(document.documentElement.classList.contains('native-macos')).toBe(
      false,
    );
  });
});
