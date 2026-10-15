import { afterEach, describe, expect, it, vi } from 'vitest';
import { installClientHost, type ClientHost } from '@/platform';
import { saveFile } from '@/platform/saveFile';
import { notify } from '@repo/ui-kit/feedback/notify';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('saveFile', () => {
  it('delegates persistence to the installed client host', async () => {
    const save = vi
      .fn<ClientHost['files']['save']>()
      .mockResolvedValue('cancelled');
    cleanup.push(
      installClientHost({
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
          save,
          pickFiles: async () => ({ status: 'cancelled' }),
        },
        renderer: {
          kind: 'wasm',
          load: async () => {
            throw new Error('Render core is unavailable in the save test host');
          },
        },
        detachedRenderer: {
          createSession(): never {
            throw new Error(
              'Detached renderer is unavailable in the save test host',
            );
          },
        },
        configureViewport: () => () => {},
        sessionCarrier: { kind: 'cookie' as const },
      }),
    );

    await expect(saveFile('data', 'file.txt', 'text/plain')).resolves.toBe(
      'cancelled',
    );
    expect(save).toHaveBeenCalledWith('data', 'file.txt', 'text/plain');
  });

  it('notifies exactly once when the host reports a failed save', async () => {
    cleanup.push(installClientHost(hostWithSave(async () => 'failed')));

    await expect(saveFile('data', 'file.txt', 'text/plain')).resolves.toBe(
      'failed',
    );
    expect(notify).toHaveBeenCalledOnce();
  });

  it('keeps cancellation quiet', async () => {
    cleanup.push(installClientHost(hostWithSave(async () => 'cancelled')));

    await expect(saveFile('data', 'file.txt', 'text/plain')).resolves.toBe(
      'cancelled',
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies exactly once when the host throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    cleanup.push(
      installClientHost(
        hostWithSave(async () => {
          throw new Error('save crashed');
        }),
      ),
    );

    await expect(saveFile('data', 'file.txt', 'text/plain')).resolves.toBe(
      'failed',
    );
    expect(notify).toHaveBeenCalledOnce();
  });
});

function hostWithSave(save: ClientHost['files']['save']): ClientHost {
  return {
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
      save,
      pickFiles: async () => ({ status: 'cancelled' }),
    },
    renderer: {
      kind: 'wasm',
      load: async () => {
        throw new Error('Render core is unavailable in the save test host');
      },
    },
    detachedRenderer: {
      createSession(): never {
        throw new Error(
          'Detached renderer is unavailable in the save test host',
        );
      },
    },
    configureViewport: () => () => {},
    sessionCarrier: { kind: 'cookie' as const },
  };
}
