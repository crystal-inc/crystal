import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  pageEditorSpaceAnchor,
  workspaceIdFromPageEditorSpaceAnchor,
} from '@/features/editor/core/workspace/usePageEditorSpaceAnchor';
import { storedWorkspaceRefKey } from '@/features/workspace-runtime/storedWorkspaceRef';

it.prop({ workspaceId: fc.uuid(), pageId: fc.uuid() })(
  'restores legacy browser ownership from a plain page anchor',
  ({ workspaceId, pageId }) => {
    expect(
      workspaceIdFromPageEditorSpaceAnchor(
        pageEditorSpaceAnchor(workspaceId, pageId),
      ),
    ).toBe(workspaceId);
  },
);

it.prop({
  workspaceId: fc.stringMatching(/^[a-zA-Z0-9:_-]{1,64}$/),
  pageId: fc.uuid(),
  local: fc.boolean(),
})(
  'restores the workspace id rather than its encoded origin from scoped page anchors',
  ({ workspaceId, pageId, local }) => {
    const key = storedWorkspaceRefKey({
      workspaceId,
      origin: local
        ? { kind: 'local', accountId: 'reader', libraryId: 'library' }
        : {
            kind: 'hosted',
            accountId: 'reader',
            endpoint: 'https://api.example.test/',
            linkId: 'shared-link',
          },
    });
    expect(
      workspaceIdFromPageEditorSpaceAnchor(pageEditorSpaceAnchor(key, pageId)),
    ).toBe(workspaceId);
  },
);
