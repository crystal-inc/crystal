import type { ReactNode } from 'react';
import type { Project } from '@repo/workspace';
import { WorkspaceCollectionFrame } from '../../workspace-collection/WorkspaceCollectionFrame';

interface ProjectCollectionFrameProps {
  project: Project;
  actions: ReactNode;
  children: ReactNode;
}

export function ProjectCollectionFrame({
  project,
  actions,
  children,
}: ProjectCollectionFrameProps) {
  return (
    <WorkspaceCollectionFrame
      ariaLabel={`${project.name} workspace collection`}
      toolbarAriaLabel={`${project.name} actions`}
      actions={actions}
    >
      {children}
    </WorkspaceCollectionFrame>
  );
}
