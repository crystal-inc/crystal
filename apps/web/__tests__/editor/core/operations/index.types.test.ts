import { describe, it, expectTypeOf } from 'vitest';
import type { WorkspaceActions } from '@repo/workspace/surface';
import * as actions from '@/features/editor/core/operations';

describe('canonical operations barrel', () => {
  it('satisfies WorkspaceActions interface', () => {
    expectTypeOf(actions).toMatchTypeOf<WorkspaceActions>();
  });
});
