import type { ComponentPropsWithoutRef } from 'react';
import { CollectionLayoutContext } from '../../workspace-collection/view-mode/CollectionLayoutContext';
import { useCollectionViewMode } from '../../workspace-collection/view-mode/useCollectionViewMode';

/** How many files a dashboard band shows: one row, the rest is one click away in the sidebar. */
export const DASHBOARD_ROW_SIZE = 4;

/** One band of files across the dashboard's column: a row of cards, or a short list. */
export function DashboardRow(props: ComponentPropsWithoutRef<'ul'>) {
  const { mode } = useCollectionViewMode();
  return (
    <CollectionLayoutContext value={mode}>
      <ul
        className={`list-none p-0 ${mode === 'list' ? 'flex flex-col gap-0.5' : 'grid grid-cols-4 gap-4'}`}
        {...props}
      />
    </CollectionLayoutContext>
  );
}
