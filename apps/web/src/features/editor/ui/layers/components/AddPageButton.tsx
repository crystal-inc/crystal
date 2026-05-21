import { Plus } from 'lucide-react';
import { usePageActions } from '@/features/editor/core/hooks';
import { useLayersContext } from '../context/LayersContext';

/** Section-header action button: adds a new page and immediately opens its
 *  inline rename. Mirrors the `+` pattern on the right-panel sections. */
export function LayersAddPageButton() {
  const { addPage } = usePageActions();
  const {
    actions: { setEditingPageId },
  } = useLayersContext();

  const handleClick = () => {
    addPage().then(setEditingPageId).catch((e) => console.error('Add page failed:', e));
  };

  return (
    <button
      type='button'
      onClick={handleClick}
      aria-label='Add page'
      className='flex items-center justify-center w-5 h-5 rounded-md cursor-pointer text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors'
    >
      <Plus size={14} />
    </button>
  );
}
