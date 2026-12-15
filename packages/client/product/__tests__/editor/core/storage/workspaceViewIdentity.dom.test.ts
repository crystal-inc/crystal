import { expect, it } from 'vitest';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import type { WorkspaceRef } from '@repo/workspace';

it('keeps same-ID native preferences separate and reads previous hosted UI state', () => {
  const ref = (libraryId: string): WorkspaceRef => ({
    workspaceId: 'same-id',
    origin: { kind: 'local', accountId: 'account', libraryId },
  });
  const a = workspaceViewIdentity('same-id', ref('library-a'));
  const b = workspaceViewIdentity('same-id', ref('library-b'));
  const hosted = workspaceViewIdentity('same-id', {
    workspaceId: 'same-id',
    origin: {
      kind: 'hosted',
      accountId: 'account',
      endpoint: 'https://api.example.test/',
      sessionId: 'current-session',
    },
  });
  expect(a.key).not.toBe(b.key);
  expect(a.legacyKey).toBeUndefined();
  expect(b.legacyKey).toBeUndefined();
  // A hosted file still reads what was saved under its bare id.
  expect(hosted.legacyKey).toBe('same-id');
  expect(hosted.key).not.toContain('current-session');
  expect(workspaceViewIdentity('same-id')).toEqual({ key: 'same-id' });
  expect(() => workspaceViewIdentity('other-id', ref('library-a'))).toThrow();
});
