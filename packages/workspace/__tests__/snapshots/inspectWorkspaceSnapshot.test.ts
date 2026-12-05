import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '@repo/engine/scene';
import { WorkspaceDoc, inspectWorkspaceSnapshot } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(documents.splice(0).map((doc) => doc.destroy()));
});

async function workspaceState(): Promise<Uint8Array> {
  const doc = await WorkspaceTesting.open({ workspaceId: 'snapshot-doc' });
  documents.push(doc);
  return doc.captureSnapshot().update;
}

function withWorkspaceMutation(
  state: Uint8Array,
  edit: (doc: Y.Doc) => void,
): Uint8Array {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    edit(doc);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

const inspect = (state: Uint8Array, workspaceId = 'snapshot-doc') =>
  inspectWorkspaceSnapshot(state, { workspaceId, maxBytes: 8 * 1024 * 1024 });

describe('inspectWorkspaceSnapshot', () => {
  it('reads a complete document directly and enforces its identity and byte ceiling', async () => {
    const state = await workspaceState();
    const before = state.slice();
    const hydrate = vi.spyOn(WorkspaceDoc, 'createEphemeralFromSnapshot');
    const graphs = vi.spyOn(SceneGraph.prototype, 'getAllNodes');

    expect(inspect(state)).toEqual({ ok: true });
    expect(state).toEqual(before);
    expect(hydrate).not.toHaveBeenCalled();
    expect(graphs).not.toHaveBeenCalled();
    expect(inspect(state, 'other')).toEqual({
      ok: false,
      code: 'WORKSPACE_IDENTITY_MISMATCH',
    });
    expect(
      inspectWorkspaceSnapshot(state, {
        workspaceId: 'snapshot-doc',
        maxBytes: state.byteLength - 1,
      }),
    ).toEqual({ ok: false, code: 'INVALID_WORKSPACE_SNAPSHOT' });
  });

  it('refuses empty, malformed and history-dependent updates', () => {
    const empty = new Y.Doc();
    expect(inspect(Y.encodeStateAsUpdate(empty)).ok).toBe(false);
    empty.destroy();
    expect(inspect(new Uint8Array([255, 255])).ok).toBe(false);

    const base = new Y.Doc();
    base.getMap('meta').set('workspaceId', 'snapshot-doc');
    const vector = Y.encodeStateVector(base);
    base.getMap('meta').set('later', 1);
    const partial = Y.encodeStateAsUpdate(base, vector);
    base.destroy();
    expect(inspect(partial)).toEqual({
      ok: false,
      code: 'INCOMPLETE_WORKSPACE_SNAPSHOT',
    });
  });

  it('rejects unsupported schema and independent visible or tombstoned forbidden roots', async () => {
    const base = await workspaceState();
    const legacy = withWorkspaceMutation(base, (doc) =>
      doc.getMap('meta').set('storeVersion', 1),
    );
    expect(inspect(legacy)).toEqual({
      ok: false,
      code: 'INCOMPATIBLE_WORKSPACE_SCHEMA',
    });

    for (const [root, code] of [
      ['unknown-root', 'INCOMPATIBLE_WORKSPACE_SCHEMA'],
      ['designAgentCommits', 'PROTECTED_ROOT_MUTATION'],
    ] as const) {
      const forged = withWorkspaceMutation(base, (doc) =>
        doc.getMap(root).set('forged', 'receipt'),
      );
      expect(inspect(forged), root).toMatchObject({ ok: false, code });
    }

    const tombstoned = withWorkspaceMutation(base, (doc) => {
      const root = doc.getMap('designAgentCommits');
      root.set('forged', 'receipt');
      root.delete('forged');
    });
    expect(inspect(tombstoned)).toMatchObject({
      ok: false,
      code: 'PROTECTED_ROOT_MUTATION',
    });
  });
});
