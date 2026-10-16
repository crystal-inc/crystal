import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { inspectRawWorkspaceUpdateProtection } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../../src/testing';

const work = vi.hoisted(() => ({
  active: false,
  encodedStructs: [] as number[],
}));
vi.mock('yjs', async (original) => {
  const actual = await original<typeof import('yjs')>();
  return {
    ...actual,
    encodeStateAsUpdate: (
      ...args: Parameters<typeof actual.encodeStateAsUpdate>
    ) => {
      if (work.active)
        work.encodedStructs.push(
          [...args[0].store.clients.values()].reduce(
            (sum, structs) => sum + structs.length,
            0,
          ),
        );
      return actual.encodeStateAsUpdate(...args);
    },
  };
});
afterEach(() => {
  work.active = false;
  work.encodedStructs = [];
});

it('keeps validation encoding work independent of unrelated document values', async () => {
  const workspace = await WorkspaceTesting.open({
    workspaceId: 'root-protection-work',
  });
  try {
    const background = new Y.Map();
    workspace.ydoc.getMap('meta').set('unrelated-background', background);
    workspace.ydoc.transact(() => {
      for (let i = 0; i < 5000; i++)
        background.set(`key-${i}`, { payload: 'x'.repeat(100) });
    });
    let update!: Uint8Array;
    workspace.ydoc.once('update', (bytes) => {
      update = bytes.slice();
    });
    workspace.ydoc.getMap('meta').set('small-edit', 'new');
    const before = Y.encodeStateAsUpdate(workspace.ydoc);
    work.active = true;
    const result = inspectRawWorkspaceUpdateProtection(workspace, update);
    work.active = false;
    expect(result).toEqual({ ok: true });
    expect(work.encodedStructs.length).toBeGreaterThan(0);
    expect(Math.max(...work.encodedStructs)).toBeLessThan(100);
    expect(Buffer.compare(Y.encodeStateAsUpdate(workspace.ydoc), before)).toBe(
      0,
    );
    expect(background.size).toBe(5000);
  } finally {
    await workspace.destroy();
  }
});
