import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  parseWorkspaceRef,
  workspaceRefKey,
  type WorkspaceRef,
} from '../../../src/design-document/WorkspaceRef';

it.prop([fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 })])(
  'tagged local identities cannot alias through delimiters',
  (suffix, document) => {
    const first: WorkspaceRef = {
      workspaceId: `doc:${document}`,
      origin: {
        kind: 'local',
        libraryId: `library:${suffix}`,
        accountId: 'account',
      },
    };
    const second: WorkspaceRef = {
      workspaceId: `doc:${document}`,
      origin: {
        kind: 'local',
        libraryId: 'library',
        accountId: `${suffix}:account`,
      },
    };
    expect(workspaceRefKey(first)).not.toBe(workspaceRefKey(second));
  },
);

it.prop([fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 })])(
  'local references survive JSON transport without changing their storage identity',
  (library, document) => {
    const ref: WorkspaceRef = {
      workspaceId: `doc:${document}`,
      origin: {
        kind: 'local',
        libraryId: `library:${library}`,
        accountId: 'account',
      },
    };
    const restored = parseWorkspaceRef(JSON.parse(JSON.stringify(ref)));
    expect(restored).toEqual(ref);
    expect(workspaceRefKey(restored)).toBe(workspaceRefKey(ref));
  },
);
