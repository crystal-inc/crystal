import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { inspectRawWorkspaceUpdateProtection } from '../../../src/operations/candidate/rawWorkspaceUpdateProtection';
import { WorkspaceTesting } from '../../../src/testing';

const calls = vi.hoisted(() => ({ encode: 0, docs: 0 }));
vi.mock('yjs', async (importOriginal) => {
  const yjs = await importOriginal<typeof import('yjs')>();
  class CountedDoc extends yjs.Doc {
    constructor(...args: ConstructorParameters<typeof yjs.Doc>) {
      super(...args);
      calls.docs += 1;
    }
  }
  return {
    ...yjs,
    Doc: CountedDoc,
    encodeStateAsUpdate: (
      ...args: Parameters<typeof yjs.encodeStateAsUpdate>
    ) => {
      calls.encode += 1;
      return yjs.encodeStateAsUpdate(...args);
    },
  };
});

describe('raw workspace update protection cost', () => {
  it('validates an edit without encoding or copying the document it is checked against', async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: 'raw-update-guard-cost',
    });
    const client = new Y.Doc();
    try {
      Y.applyUpdate(client, Y.encodeStateAsUpdate(workspace.ydoc));
      const from = Y.encodeStateVector(client);
      client.getMap('pluginData').set('edit', 1);
      const update = Y.encodeStateAsUpdate(client, from);

      calls.encode = 0;
      calls.docs = 0;
      expect(inspectRawWorkspaceUpdateProtection(workspace, update)).toEqual({
        ok: true,
      });
      expect(calls).toEqual({ encode: 0, docs: 0 });
    } finally {
      client.destroy();
      await workspace.destroy();
    }
  });
});
