import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { usePageActions } from '@/features/editor/core/hooks';

/** Section-header action button for adding a new page. */
export function LayersAddPageButton() {
  const { addPage } = usePageActions();

  const handleClick = () => {
    void addPage().catch((error) =>
      console.error('Add page failed:', error),
    );
  };

  return <SectionAddButton label='Add page' onClick={handleClick} />;
}
