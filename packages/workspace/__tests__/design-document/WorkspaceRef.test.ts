import { describe, expect, it } from 'vitest';
import {
  parseWorkspaceRef,
  workspaceRefKey,
  type WorkspaceRef,
} from '../../src/design-document/WorkspaceRef';

const local: WorkspaceRef = {
  workspaceId: 'same-id',
  origin: { kind: 'local', libraryId: 'library-a', accountId: 'account-a' },
};
const hosted: WorkspaceRef = {
  workspaceId: 'same-id',
  origin: {
    kind: 'hosted',
    endpoint: 'https://api.crystal.design/',
    accountId: 'account-a',
    sessionId: 'session-a',
  },
};

describe('workspace references', () => {
  it('separates the same workspace across local libraries, accounts and hosted acquisition modes', () => {
    const refs = [
      local,
      { ...local, origin: { ...local.origin, libraryId: 'library-b' } },
      { ...local, origin: { ...local.origin, accountId: 'account-b' } },
      hosted,
      { ...hosted, origin: { ...hosted.origin, sessionId: 'session-b' } },
      { ...hosted, origin: { ...hosted.origin, linkId: 'link-a' } },
    ];
    expect(
      new Set(refs.map((ref) => workspaceRefKey(parseWorkspaceRef(ref)))).size,
    ).toBe(refs.length);
  });
  it('does not let delimiter characters alias two identities', () => {
    const first: WorkspaceRef = {
      workspaceId: '文档:1',
      origin: { kind: 'local', libraryId: 'a:b', accountId: 'c' },
    };
    const second: WorkspaceRef = {
      workspaceId: '文档:1',
      origin: { kind: 'local', libraryId: 'a', accountId: 'b:c' },
    };
    expect(workspaceRefKey(first)).not.toBe(workspaceRefKey(second));
  });
  it('normalizes endpoint spelling like hosted acquisition', () => {
    const ref = parseWorkspaceRef({
      ...hosted,
      origin: { ...hosted.origin, endpoint: 'https://API.CRYSTAL.DESIGN:443' },
    });
    expect(ref).toEqual(hosted);
    expect(workspaceRefKey(ref)).toBe(workspaceRefKey(hosted));
  });

  it('rejects each malformed or credential-bearing reference', () => {
    const invalid = [
      null,
      { ...local, workspaceId: '' },
      { ...local, origin: { kind: 'local', libraryId: '', accountId: 'a' } },
      { ...local, origin: { ...local.origin, sessionId: 'unexpected' } },
      { ...hosted, origin: { ...hosted.origin, endpoint: 'file:///tmp/db' } },
      {
        ...hosted,
        origin: {
          ...hosted.origin,
          endpoint: 'https://user:secret@example.com/',
        },
      },
      {
        ...hosted,
        origin: {
          ...hosted.origin,
          endpoint: 'https://example.com/?token=secret',
        },
      },
      { ...hosted, origin: { ...hosted.origin, sessionId: '' } },
    ];
    for (const [index, value] of invalid.entries()) {
      expect(
        () => parseWorkspaceRef(value),
        'invalid reference ' + index,
      ).toThrow();
    }
  });
});
