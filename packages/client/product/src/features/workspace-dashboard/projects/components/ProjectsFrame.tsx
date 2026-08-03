import type { ReactNode } from 'react';
import { WorkspaceCollectionFrame } from '../../workspace-collection/WorkspaceCollectionFrame';

interface ProjectsFrameProps {
  actions?: ReactNode;
  children: ReactNode;
}

export function ProjectsFrame({ actions, children }: ProjectsFrameProps) {
  return (
    <WorkspaceCollectionFrame
      ariaLabel='Projects collection'
      toolbarAriaLabel='Projects actions'
      actions={actions}
    >
      {children}
    </WorkspaceCollectionFrame>
  );
}
