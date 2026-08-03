import type { MouseEvent } from 'react';
import { useNavigation } from '@/navigation/RouterProvider';
import { routeToPath } from '@/navigation/routes';
import { CollectionPage } from '../../workspace-collection/collection-page';

export function ProjectNotFound() {
  const { navigate } = useNavigation();
  const projectsRoute = { screen: 'projects' as const };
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
    navigate(projectsRoute);
  };

  return (
    <CollectionPage.Frame aria-label='Project workspace collection'>
      <CollectionPage.Toolbar aria-label='Project actions' />
      <CollectionPage.Content>
        <div
          role='alert'
          className='flex flex-col items-start gap-3 rounded-xl bg-app-surface p-4 text-foreground'
        >
          <h2 className='font-display text-title font-medium'>
            Project not found
          </h2>
          <p className='text-section-label text-foreground-muted'>
            This project doesn&apos;t exist or is no longer available.
          </p>
          <a
            href={routeToPath(projectsRoute)}
            onClick={handleClick}
            className='text-section-label font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
          >
            Back to Projects
          </a>
        </div>
      </CollectionPage.Content>
    </CollectionPage.Frame>
  );
}
