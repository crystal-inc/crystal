import type { SpecializedWorkScope } from '@repo/api-contracts/specialized-work';

export type CanvasWorkTargetIdentity = Readonly<{
  doc: Readonly<{ id: string }>;
  page: Readonly<{ id: string }>;
}>;

/** Match a specialized canvas scope to the editor's current commit target. */
export function canvasWorkScopeOwnsTarget(
  target: CanvasWorkTargetIdentity | null,
  scope: SpecializedWorkScope,
): boolean {
  return (
    target !== null &&
    target.doc.id === scope.workspaceId &&
    target.page.id === scope.target.canvasTargetId
  );
}
