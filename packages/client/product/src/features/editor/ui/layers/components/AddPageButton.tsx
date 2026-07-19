import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { usePageActions } from '@/features/editor/core/hooks';
import { useLayersContext } from '../context/LayersContext';

/** Section-header action button: adds a new page and immediately opens its
 *  inline rename. The shared `SectionAddButton` carries the look. */
export function LayersAddPageButton() {
  const { addPage } = usePageActions();
  const {
    actions: { setEditingPageId },
  } = useLayersContext();

  const handleClick = () => {
    addPage().then(setEditingPageId).catch((e) => console.error('Add page failed:', e));
  };

  return <SectionAddButton label='Add page' onClick={handleClick} />;
}
