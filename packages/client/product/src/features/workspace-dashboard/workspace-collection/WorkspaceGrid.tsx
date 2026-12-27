import type { ComponentPropsWithoutRef } from 'react';
import { COLLECTION_GRID_CLASS } from './collectionGrid';
import { CollectionLayoutContext } from './view-mode/CollectionLayoutContext';
import { useCollectionViewMode } from './view-mode/useCollectionViewMode';

/** A collection's files, as preview cards or as rows, per the person's chosen view. */
export function WorkspaceGrid({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'ul'>) {
  const { mode } = useCollectionViewMode();
  const layoutClass =
    mode === 'list' ? 'flex flex-col gap-0.5' : COLLECTION_GRID_CLASS;
  return (
    <CollectionLayoutContext value={mode}>
      <ul className={`list-none p-0 ${layoutClass} ${className}`} {...props} />
    </CollectionLayoutContext>
  );
}
