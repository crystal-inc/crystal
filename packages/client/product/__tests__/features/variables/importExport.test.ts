import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';

import { importTokens } from '@/features/variables/shared/operations/importExport';
import { addTestSet } from '../../_variableTestUtils';

describe('token import replacement preflight', () => {
  it('rejects a malformed canonical Glaze export before deleting or notifying', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `tokens-import-${crypto.randomUUID()}`,
    });
    addTestSet(doc.tokenStore, { id: 'existing', name: 'Existing', tokens: {} });
    const listener = vi.fn();
    doc.tokenStore.subscribe(listener);

    const file = new File(
      [
        JSON.stringify({
          kind: 'glaze-token-store',
          schemaVersion: 1,
          sets: { imported: { name: 'Imported', tokens: null } },
          modes: {},
          collections: {},
          activeModes: {},
          setStatuses: { imported: 'enabled' },
        }),
      ],
      'tokens.tokens.json',
      { type: 'application/json' },
    );

    const result = await importTokens(doc, file);

    expect(result.ok).toBe(false);
    expect(doc.tokenStore.getSet('existing')?.name).toBe('Existing');
    expect(listener).not.toHaveBeenCalled();
    await doc.destroy();
  });

  it('accepts only the canonical Token schema and replaces in one undo entry', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `tokens-import-${crypto.randomUUID()}`,
    });
    addTestSet(doc.tokenStore, { id: 'existing', name: 'Existing', tokens: {} });
    const beforeUndo = doc.undo.undoStackLength;
    const file = new File([JSON.stringify({
      kind: 'crystal-token-store',
      schemaVersion: 1,
      tokens: {},
      tokenSets: { imported: { id: 'imported', name: 'Imported' } },
      themes: {},
      themeGroups: {},
      activeThemes: {},
      tokenSetOrder: ['imported'],
      tokenSetStatuses: { imported: 'enabled' },
    })], 'tokens.crystal.json', { type: 'application/json' });

    const result = await importTokens(doc, file);

    expect(result).toEqual({ ok: true });
    expect(doc.tokenStore.getSetOrder()).toEqual(['imported']);
    expect(doc.undo.undoStackLength).toBe(beforeUndo + 1);
    await doc.destroy();
  });
});
