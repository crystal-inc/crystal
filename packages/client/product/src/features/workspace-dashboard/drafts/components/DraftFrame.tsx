import type { ReactNode } from 'react';
import { WorkspaceCollectionFrame } from '../../workspace-collection/WorkspaceCollectionFrame';

interface DraftFrameProps {
  actions?: ReactNode;
  children: ReactNode;
}

export function DraftFrame({ actions, children }: DraftFrameProps) {
  return (
    <WorkspaceCollectionFrame
      ariaLabel='Drafts workspace collection'
      toolbarAriaLabel='Drafts actions'
      actions={actions}
    >
      {children}
    </WorkspaceCollectionFrame>
  );
}
