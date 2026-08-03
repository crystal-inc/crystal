import type { ReactNode } from 'react';
import { CollectionPage } from './collection-page';

interface WorkspaceCollectionFrameProps {
  actions?: ReactNode;
  ariaLabel: string;
  toolbarAriaLabel: string;
  children: ReactNode;
}

export function WorkspaceCollectionFrame({
  actions,
  ariaLabel,
  toolbarAriaLabel,
  children,
}: WorkspaceCollectionFrameProps) {
  return (
    <CollectionPage.Frame aria-label={ariaLabel}>
      <CollectionPage.Toolbar aria-label={toolbarAriaLabel}>
        {actions}
      </CollectionPage.Toolbar>
      {children}
    </CollectionPage.Frame>
  );
}
