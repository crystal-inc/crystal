import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';

import { importVariables } from '@/features/variables/shared/operations/importExport';
import { addTestSet } from '../../_variableTestUtils';

describe('variable import replacement preflight', () => {
  it('rejects a malformed canonical Crystal export before deleting or notifying', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `variables-import-${crypto.randomUUID()}`,
    });
    addTestSet(doc.variableStore, { id: 'existing', name: 'Existing', variables: {} });
    const listener = vi.fn();
    doc.variableStore.subscribe(listener);

    const file = new File(
      [
        JSON.stringify({
          kind: 'crystal-variable-store',
          schemaVersion: 1,
          sets: { imported: { name: 'Imported', variables: null } },
          modes: {},
          collections: {},
          activeModes: {},
          setStatuses: { imported: 'enabled' },
        }),
      ],
      'variables.tokens.json',
      { type: 'application/json' },
    );

    const result = await importVariables(doc, file);

    expect(result.ok).toBe(false);
    expect(doc.variableStore.getSet('existing')?.name).toBe('Existing');
    expect(listener).not.toHaveBeenCalled();
    await doc.destroy();
  });
});
