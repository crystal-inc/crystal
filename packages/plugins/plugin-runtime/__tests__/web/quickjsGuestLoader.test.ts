import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { loadQuickJsGuest } from '../../src/web/generated/quickjsGuestLoader';

const wasmUrl = new URL('../../src/web/generated/quickjsGuest.wasm', import.meta.url);

describe('QuickJS-NG WASM guest', () => {
  it('runs the same closed module and RPC contract as the native guest', async () => {
    const guest = await loadQuickJsGuest(await readFile(wasmUrl));
    const response = guest.execute({
      entryModule: 'src/main.js',
      modules: {
        'src/main.js': "import { value } from './value.js'; import { rpc } from '@glaze/plugin'; rpc('document.read', { id: 'n1' }); export default { value, fetch: typeof fetch, date: typeof Date };",
        'src/value.js': 'export const value = 42;',
      },
    });

    expect(response).toEqual({
      status: 'ok',
      result: { value: 42, fetch: 'undefined', date: 'undefined' },
      rpcCalls: [{ sequence: 0, method: 'document.read', payload: { id: 'n1' } }],
    });
  });

  it('denies modules outside the installed artifact', async () => {
    const guest = await loadQuickJsGuest(await readFile(wasmUrl));
    expect(guest.execute({
      entryModule: 'main.js',
      modules: { 'main.js': "import value from 'not-installed'; export default value;" },
    })).toMatchObject({ status: 'error', kind: 'ModuleDenied' });
  });

  it('interrupts unbounded work with the guest deadline', async () => {
    const guest = await loadQuickJsGuest(await readFile(wasmUrl), {
      sourceBytes: 64 * 1024,
      resultBytes: 8 * 1024,
      rpcFrameBytes: 4 * 1024,
      rpcCalls: 32,
      heapBytes: 4 * 1024 * 1024,
      stackBytes: 256 * 1024,
      deadlineMs: 50,
    });
    expect(guest.execute({
      entryModule: 'main.js',
      modules: { 'main.js': 'while (true) {} export default null;' },
    })).toMatchObject({ status: 'error', kind: 'DeadlineExceeded' });
  });
});
