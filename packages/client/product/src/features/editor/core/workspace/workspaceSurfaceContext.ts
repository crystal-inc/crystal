import { createContext } from 'react';
import type { WorkspaceSurface } from '@repo/workspace/surface';

export const WorkspaceSurfaceContext = createContext<WorkspaceSurface | null>(
  null,
);
