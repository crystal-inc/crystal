import type { ReactNode } from 'react';
import { WorkspaceCollectionFrame } from '../../workspace-collection/WorkspaceCollectionFrame';

export function ProjectStatusFrame({ children }: { children: ReactNode }) {
  return (
    <WorkspaceCollectionFrame
      ariaLabel='Project workspace collection'
      toolbarAriaLabel='Project actions'
    >
      {children}
    </WorkspaceCollectionFrame>
  );
}
