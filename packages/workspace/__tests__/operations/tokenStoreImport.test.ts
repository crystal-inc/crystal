import { createTestNode } from '@repo/engine/testing';
import {
  serializeTokenStore,
  type SerializedTokenStoreV1,
} from '@repo/engine/tokens';
import { describe, expect, it } from 'vitest';
import { importTokenStore } from '../../src/operations/tokens';
import { WorkspaceTesting } from '../../src/testing';

function nativeStore(
  overrides: Partial<SerializedTokenStoreV1> = {},
): SerializedTokenStoreV1 {
  return {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens: {
      'brand-color': {
        id: 'brand-color',
        tokenSetId: 'brand',
        path: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#336699ff' },
      },
    },
    tokenSets: { brand: { id: 'brand', name: 'Brand' } },
    themes: {
      dark: {
        id: 'dark',
        name: 'Dark',
        themeGroupId: 'scheme',
        tokenSetStatuses: { brand: 'enabled' },
      },
    },
    themeGroups: {
      scheme: { id: 'scheme', name: 'Scheme', themeIds: ['dark'] },
    },
    activeThemes: { scheme: 'dark' },
    tokenSetOrder: ['brand'],
    tokenSetStatuses: { brand: 'disabled' },
    ...overrides,
  };
}

describe('Token store workspace import', () => {
  it('rejects a late malformed Theme before opening an undoable write', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'token-import-malformed' });
    try {
      const beforeBytes = doc.captureSnapshot().update;
      const beforeUndo = doc.undo.undoStackLength;
      const input = nativeStore({
        themes: {
          dark: {
            id: 'dark',
            name: 'Dark',
            themeGroupId: 'missing-group',
            tokenSetStatuses: { brand: 'enabled' },
          },
        },
      });

      const result = await importTokenStore(doc, {
        format: 'native',
        mode: 'replace',
        input,
      });

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('Expected malformed import to fail');
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'dangling-relation' }),
      );
      expect(doc.captureSnapshot().update).toEqual(beforeBytes);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });

  it('rejects replace when a persisted node Theme override would dangle', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'token-import-node-theme' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect', {
        variableModeOverrides: { overrides: { density: 'compact' } },
      });
      page.sceneGraph.addNode(node);
      const beforeBytes = doc.captureSnapshot().update;
      const beforeUndo = doc.undo.undoStackLength;

      const result = await importTokenStore(doc, {
        format: 'native',
        mode: 'replace',
        input: nativeStore(),
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [{ code: 'dangling-relation' }],
      });
      expect(doc.captureSnapshot().update).toEqual(beforeBytes);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });

  it('commits replace plus derived propagation as one undoable action', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'token-import-atomic' });
    try {
      doc.variableStore.addSet({ id: 'old', name: 'Old', variables: {} });
      const before = serializeTokenStore(doc.variableStore);
      const beforeUndo = doc.undo.undoStackLength;

      const result = await importTokenStore(doc, {
        format: 'native',
        mode: 'replace',
        input: nativeStore(),
      });

      expect(result).toMatchObject({ ok: true });
      expect(serializeTokenStore(doc.variableStore)).toEqual(nativeStore());
      expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
      await doc.undo.undoAsync();
      expect(serializeTokenStore(doc.variableStore)).toEqual(before);
    } finally {
      await doc.destroy();
    }
  });

  it('rejects an append collision with byte-identical state and zero undo entries', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'token-import-append-collision' });
    try {
      doc.variableStore.addSet({ id: 'brand', name: 'Existing Brand', variables: {} });
      const beforeBytes = doc.captureSnapshot().update;
      const beforeUndo = doc.undo.undoStackLength;

      const result = await importTokenStore(doc, {
        format: 'native',
        mode: 'append',
        input: nativeStore(),
      });

      expect(result).toMatchObject({
        ok: false,
        diagnostics: [expect.objectContaining({ code: 'collision' })],
      });
      expect(doc.captureSnapshot().update).toEqual(beforeBytes);
      expect(doc.undo.undoStackLength).toBe(beforeUndo);
    } finally {
      await doc.destroy();
    }
  });
});
