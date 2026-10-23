import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { CollectionPage } from '../../workspace-collection/collection-page';

export function ProjectNotFound() {
  return (
    <CollectionPage.Frame aria-label='Project file collection'>
      <CollectionPage.Toolbar aria-label='Project actions' />
      <CollectionPage.Content>
        <InlineNotice appearance='surface' severity='error'>
          <h1 className='font-display text-title font-medium'>
            Project not found
          </h1>
          <p className='mt-1'>
            This project doesn&apos;t exist or is no longer available.
          </p>
        </InlineNotice>
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
