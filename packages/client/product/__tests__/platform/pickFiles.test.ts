import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installClientHost,
  type ClientHost,
  type PickFilesRequest,
  type PickFilesResult,
} from '@/platform';
import { pickFiles } from '@/platform/pickFiles';

const request: PickFilesRequest = {
  selection: 'single',
  filters: [{ label: 'Figma', extensions: ['fig'] }],
};

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

describe('pickFiles', () => {
  it.each<PickFilesResult>([
    { status: 'cancelled' },
    { status: 'failed', code: 'unavailable', retryable: false },
    {
      status: 'selected',
      files: [
        {
          name: 'library.fig',
          toFile: async () => new File([], 'library.fig'),
        },
      ],
    },
  ])('preserves the host result $status', async (hostResult) => {
    const hostPickFiles = vi.fn(async () => hostResult);
    cleanup = installClientHost(hostWithPicker(hostPickFiles));

    await expect(pickFiles(request)).resolves.toBe(hostResult);
    expect(hostPickFiles).toHaveBeenCalledWith(request);
  });

  it('returns busy without opening a second picker while one is pending', async () => {
    let finishFirst!: (result: PickFilesResult) => void;
    const firstResult = new Promise<PickFilesResult>((resolve) => {
      finishFirst = resolve;
    });
    const hostPickFiles = vi.fn(() => firstResult);
    cleanup = installClientHost(hostWithPicker(hostPickFiles));

    const pending = pickFiles(request);

    await expect(pickFiles(request)).resolves.toEqual({
      status: 'failed',
      code: 'busy',
      retryable: true,
    });
    expect(hostPickFiles).toHaveBeenCalledOnce();

    finishFirst({ status: 'cancelled' });
    await expect(pending).resolves.toEqual({ status: 'cancelled' });

    await pickFiles(request);
    expect(hostPickFiles).toHaveBeenCalledTimes(2);
  });

  it('normalizes host exceptions and releases the busy guard', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const hostPickFiles = vi
      .fn<ClientHost['files']['pickFiles']>()
      .mockRejectedValueOnce(new Error('host unavailable'))
      .mockResolvedValueOnce({ status: 'cancelled' });
    cleanup = installClientHost(hostWithPicker(hostPickFiles));

    await expect(pickFiles(request)).resolves.toEqual({
      status: 'failed',
      code: 'system',
      retryable: true,
    });
    await expect(pickFiles(request)).resolves.toEqual({ status: 'cancelled' });
    expect(hostPickFiles).toHaveBeenCalledTimes(2);
  });
});

function hostWithPicker(
  hostPickFiles: ClientHost['files']['pickFiles'],
): ClientHost {
  return {
    sessionCarrier: { kind: 'cookie' },
    navigation: {
      currentPath: () => '/',
      currentQuery: () => '',
      currentHash: () => '',
      replace: (_path: string) => {},
      push: () => {},
      back: () => {},
      forward: () => {},
      subscribe: () => () => {},
    },
    files: {
      save: async () => 'saved',
      pickFiles: hostPickFiles,
    },
    renderer: {
      kind: 'wasm',
      load: async () => {
        throw new Error('Render core is unavailable in the picker test host');
      },
    },
    detachedRenderer: {
      createSession(): never {
        throw new Error(
          'Detached renderer is unavailable in the picker test host',
        );
      },
    },
    configureViewport: () => () => {},
  };
}
