import { use } from 'react';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import { WorkspaceSurfaceContext } from './workspaceSurfaceContext';

export function useWorkspaceSurface(): WorkspaceSurface {
  const surface = use(WorkspaceSurfaceContext);
  if (!surface) throw new Error('WorkspaceSurfaceProvider missing in the tree');
  return surface;
}
