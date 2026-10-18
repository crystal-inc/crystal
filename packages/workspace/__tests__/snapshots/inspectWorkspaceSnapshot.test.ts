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

async function stateOf(
  edit?: (doc: WorkspaceDoc) => void,
): Promise<Uint8Array> {
  const doc = await WorkspaceTesting.open({ workspaceId: 'snapshot-doc' });
  documents.push(doc);
  edit?.(doc);
  return doc.captureSnapshot().update;
}

const inspect = (state: Uint8Array, workspaceId = 'snapshot-doc') =>
  inspectWorkspaceSnapshot(state, { workspaceId, maxBytes: 8 * 1024 * 1024 });

describe('inspectWorkspaceSnapshot', () => {
  it('accepts a complete document without changing its bytes', async () => {
    const state = await stateOf();
    const before = state.slice();
    expect(inspect(state)).toEqual({ ok: true });
    expect(state).toEqual(before);
  });

  it('never builds the document it inspects', async () => {
    const state = await stateOf();
    const hydrate = vi.spyOn(WorkspaceDoc, 'createEphemeralFromSnapshot');
    const graphs = vi.spyOn(SceneGraph.prototype, 'getAllNodes');
    expect(inspect(state)).toEqual({ ok: true });
    expect(hydrate).not.toHaveBeenCalled();
    expect(graphs).not.toHaveBeenCalled();
  });

  it('refuses another workspace identity', async () => {
    expect(inspect(await stateOf(), 'other')).toEqual({
      ok: false,
      code: 'WORKSPACE_IDENTITY_MISMATCH',
    });
  });

  it('refuses empty, malformed and oversized bytes', async () => {
    const empty = new Y.Doc();
    expect(inspect(Y.encodeStateAsUpdate(empty)).ok).toBe(false);
    empty.destroy();
    expect(inspect(new Uint8Array([255, 255])).ok).toBe(false);
    const state = await stateOf();
    expect(
      inspectWorkspaceSnapshot(state, {
        workspaceId: 'snapshot-doc',
        maxBytes: state.byteLength - 1,
      }),
    ).toEqual({ ok: false, code: 'INVALID_WORKSPACE_SNAPSHOT' });
  });

  it('refuses a state that depends on history it does not carry', async () => {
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

  it('refuses a schema a document cannot open', async () => {
    const state = await stateOf((doc) =>
      doc.ydoc.getMap('meta').set('storeVersion', 1),
    );
    expect(inspect(state)).toEqual({
      ok: false,
      code: 'INCOMPATIBLE_WORKSPACE_SCHEMA',
    });
  });

  it.each([
    ['unknown-root', 'INCOMPATIBLE_WORKSPACE_SCHEMA'],
    ['designAgentCommits', 'PROTECTED_ROOT_MUTATION'],
  ] as const)('refuses a write to the %s root', async (root, code) => {
    const state = await stateOf((doc) =>
      doc.ydoc.getMap(root).set('forged', 'receipt'),
    );
    expect(inspect(state)).toMatchObject({ ok: false, code });
  });

  it('refuses a protected write even once it was deleted again', async () => {
    const state = await stateOf((doc) => {
      const root = doc.ydoc.getMap('designAgentCommits');
      root.set('forged', 'receipt');
      root.delete('forged');
    });
    expect(inspect(state)).toMatchObject({
      ok: false,
      code: 'PROTECTED_ROOT_MUTATION',
    });
  });
});
