import type { MouseEvent } from 'react';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath } from '@/navigation/routes';
import { CollectionPage } from '../../workspace-collection/collection-page';

export function ProjectNotFound() {
  const { navigate } = useNavigation();
  const dashboardRoute = { screen: 'dashboard' as const };
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(dashboardRoute);
  };

  return (
    <CollectionPage.Frame aria-label='Project workspace collection'>
      <CollectionPage.Toolbar aria-label='Project actions' />
      <CollectionPage.Content>
        <InlineNotice appearance='surface' severity='error'>
          <h1 className='font-display text-title font-medium'>
            Project not found
          </h1>
          <p className='mt-1'>
            This project doesn&apos;t exist or is no longer available.
          </p>
          <a
            href={routeToPath(dashboardRoute)}
            onClick={handleClick}
            className='mt-2 inline-block font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
          >
            Back to Dashboard
          </a>
        </InlineNotice>
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
