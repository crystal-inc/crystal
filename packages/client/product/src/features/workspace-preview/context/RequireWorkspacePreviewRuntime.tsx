import type { ReactNode } from 'react';
import { useOptionalWorkspacePreviewRuntime } from './WorkspacePreviewContext';

/**
 * Withholds its subtree until a preview runtime is published.
 *
 * The runtime is derived from the catalog and appears one commit after it, so
 * screens whose data hooks require it — the collections that draw workspace
 * cards — declare that here rather than each hook having to survive the gap.
 */
export function RequireWorkspacePreviewRuntime({
  children,
}: {
  children: ReactNode;
}) {
  const runtime = useOptionalWorkspacePreviewRuntime();
  if (!runtime) return null;

  return <>{children}</>;
}
