import { Children, useState, type ComponentPropsWithoutRef } from 'react';
import { flushSync } from 'react-dom';
import { RestInSlices } from '@/shared/components/RestInSlices';
import { COLLECTION_GRID_CLASS } from './collectionGrid';
import { CollectionLayoutContext } from './view-mode/CollectionLayoutContext';
import { useCollectionViewMode } from './view-mode/useCollectionViewMode';

/** Files drawn with the page itself: more than a large window shows. */
const FIRST_FILES = 60;

/**
 * A collection's files, as preview cards or as rows, per the person's chosen
 * view. A long collection opens on its first files and draws the rest right
 * after, a few in each frame.
 */
export function WorkspaceGrid({
  className = '',
  children,
  ...props
}: ComponentPropsWithoutRef<'ul'>) {
  const { mode } = useCollectionViewMode();
  const files = Children.toArray(children);
  const [drawn, setDrawn] = useState(FIRST_FILES);
  const layoutClass =
    mode === 'list' ? 'flex flex-col gap-0.5' : COLLECTION_GRID_CLASS;
  return (
    <CollectionLayoutContext value={mode}>
      <ul className={`list-none p-0 ${layoutClass} ${className}`} {...props}>
        {files.slice(0, drawn)}
      </ul>
      {drawn < files.length ? (
        <RestInSlices
          onDraw={(count) => flushSync(() => setDrawn((now) => now + count))}
        />
      ) : null}
    </CollectionLayoutContext>
  );
}
