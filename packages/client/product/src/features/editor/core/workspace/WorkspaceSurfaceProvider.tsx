import type { ReactNode } from 'react';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import { WorkspaceSurfaceContext } from './workspaceSurfaceContext';

export function WorkspaceSurfaceProvider({
  value,
  children,
}: {
  readonly value: WorkspaceSurface;
  readonly children: ReactNode;
}) {
  return (
    <WorkspaceSurfaceContext value={value}>{children}</WorkspaceSurfaceContext>
  );
}
