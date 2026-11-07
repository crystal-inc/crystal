import type { ComponentPropsWithoutRef } from 'react';
import { CollectionLayoutContext } from './view-mode/CollectionLayoutContext';
import { useCollectionViewMode } from './view-mode/useCollectionViewMode';

/** A collection's files, as preview cards or as rows, per the person's chosen view. */
export function WorkspaceGrid({
  className = '',
  ...props
}: ComponentPropsWithoutRef<'ul'>) {
  const { mode } = useCollectionViewMode();
  const layoutClass =
    mode === 'list'
      ? 'flex flex-col gap-0.5'
      : 'grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-5 gap-y-7';
  return (
    <CollectionLayoutContext value={mode}>
      <ul className={`list-none p-0 ${layoutClass} ${className}`} {...props} />
    </CollectionLayoutContext>
  );
}
