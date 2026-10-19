import { afterEach, expect, it } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});
it('isolates the pool and persistent bytes by cache identity while retaining the resource id and legacy cache', async () => {
  const workspaceId = crypto.randomUUID();
  const legacy = await WorkspaceDoc.open({ workspaceId });
  legacy.renamePage(legacy.getPages()[0]!.id, 'Legacy retained');
  await legacy.destroy();
  const first = await WorkspaceDoc.open({ workspaceId, cacheKey: 'origin-a' });
  docs.push(first);
  first.renamePage(first.getPages()[0]!.id, 'A pending');
  const other = await WorkspaceDoc.open({ workspaceId, cacheKey: 'origin-b' });
  docs.push(other);
  expect(other).not.toBe(first);
  expect(other.id).toBe(workspaceId);
  expect(other.getPages()[0]!.name).not.toBe('A pending');
  expect(first.getPages()[0]!.name).not.toBe('Legacy retained');
  await first.destroy();
  docs.splice(docs.indexOf(first), 1);
  const reopened = await WorkspaceDoc.open({
    workspaceId,
    cacheKey: 'origin-a',
  });
  docs.push(reopened);
  expect(reopened.getPages()[0]!.name).toBe('A pending');
  const reopenedLegacy = await WorkspaceDoc.open({ workspaceId });
  docs.push(reopenedLegacy);
  expect(reopenedLegacy.getPages()[0]!.name).toBe('Legacy retained');
});
