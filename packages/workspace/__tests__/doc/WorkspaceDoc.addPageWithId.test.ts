import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';

describe('WorkspaceDoc.addPage with an explicit id', () => {
  it('creates the page under the given id and rejects a duplicate', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-add-page-id' });
    expect(doc.addPage('Two', { id: 'p-two' })).toBe('p-two');
    expect(doc.getPage('p-two')?.name).toBe('Two');
    expect(doc.getPages().map((p) => p.id)).toContain('p-two');
    expect(() => doc.addPage('Dup', { id: 'p-two' })).toThrow(/already exists/);
    await doc.destroy();
  });
});
