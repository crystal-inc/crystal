import { afterEach, describe, expect, it, vi } from 'vitest';
import { installClientHost, type ClientHost } from '@/platform';
import { saveFile } from '@/platform/saveFile';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

describe('saveFile', () => {
  it('delegates persistence to the installed client host', async () => {
    const save = vi.fn<ClientHost['files']['save']>().mockResolvedValue('cancelled');
    cleanup.push(
      installClientHost({
        runtime: 'web',
        os: 'browser',
        navigation: {
          currentPath: () => '/',
          push: () => {},
          subscribe: () => () => {},
        },
        files: { save },
        renderer: { kind: 'wasm' },
        configureViewport: () => () => {},
      }),
    );

    await expect(saveFile('data', 'file.txt', 'text/plain')).resolves.toBe('cancelled');
    expect(save).toHaveBeenCalledWith('data', 'file.txt', 'text/plain');
  });
});
