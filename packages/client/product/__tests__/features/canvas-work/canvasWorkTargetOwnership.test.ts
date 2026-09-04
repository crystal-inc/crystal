import { describe, expect, it } from 'vitest';
import type { SpecializedWorkScope } from '@repo/api-contracts/specialized-work';
import { canvasWorkScopeOwnsTarget } from '@/features/canvas-work/canvasWorkTargetOwnership';

const scope: SpecializedWorkScope = {
  conversationId: 'conversation-1',
  workspaceId: 'workspace-1',
  rootRunId: 'run-1',
  target: { kind: 'canvas', canvasTargetId: 'page-1' },
};

const target = {
  doc: { id: 'workspace-1' },
  page: { id: 'page-1' },
};

describe('canvas work target ownership', () => {
  it('admits only the exact current document and page identities', () => {
    expect(canvasWorkScopeOwnsTarget(target, scope)).toBe(true);
    expect(
      canvasWorkScopeOwnsTarget(target, {
        ...scope,
        workspaceId: 'workspace-2',
      }),
    ).toBe(false);
    expect(
      canvasWorkScopeOwnsTarget(target, {
        ...scope,
        target: { kind: 'canvas', canvasTargetId: 'page-2' },
      }),
    ).toBe(false);
    expect(canvasWorkScopeOwnsTarget(null, scope)).toBe(false);
  });
});
