import type { ReactNode } from 'react';
import { WorkspaceCollectionFrame } from '../../workspace-collection/WorkspaceCollectionFrame';

export function RecentFrame({ children }: { children: ReactNode }) {
  return (
    <WorkspaceCollectionFrame
      ariaLabel='Recent workspace collection'
      toolbarAriaLabel='Recent actions'
    >
      {children}
    </WorkspaceCollectionFrame>
  );
}
