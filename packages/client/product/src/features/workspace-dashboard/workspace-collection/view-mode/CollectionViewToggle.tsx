import { LayoutGrid, List } from '@repo/ui-kit/icons';
import {
  IconSegmentedControl,
  type IconSegment,
} from '@/shared/components/IconSegmentedControl';
import type { CollectionViewMode } from './collectionViewModeStore';
import { useCollectionViewMode } from './useCollectionViewMode';

const OPTIONS: readonly IconSegment<CollectionViewMode>[] = [
  { value: 'grid', label: 'Grid view', Icon: LayoutGrid },
  { value: 'list', label: 'List view', Icon: List },
];

/** Switches every file collection between preview cards and rows. */
export function CollectionViewToggle({ className }: { className?: string }) {
  const { mode, setMode } = useCollectionViewMode();
  return (
    <IconSegmentedControl
      label='File view'
      value={mode}
      options={OPTIONS}
      onChange={setMode}
      className={className}
    />
  );
}
