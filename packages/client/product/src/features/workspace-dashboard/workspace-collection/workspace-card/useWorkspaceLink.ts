import type { MouseEvent } from 'react';
import { requestEditor } from '@/features/editor/templates/editorEntry';
import type { WorkspaceSummary } from '@repo/workspace';
import { routeToPath } from '@/navigation/routes';
import { routeForCatalog } from '@/navigation/workspaceRoutes';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceLocationLabel } from './labels';

/**
 * The editor link every presentation of a file shares: a real `href` so a
 * modified click opens it the browser's way, and a plain click handed to the
 * app's own navigation.
 */
export function useWorkspaceLink(
  workspace: WorkspaceSummary,
  onNavigate: (workspaceId: string) => void,
) {
  const catalog = useOptionalWorkspaceCatalog();
  const editorRoute = routeForCatalog(
    { screen: 'editor', workspaceId: workspace.id },
    catalog?.origin,
  );

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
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
    onNavigate(workspace.id);
  };

  return {
    href: routeToPath(editorRoute),
    onPointerEnter: requestEditor,
    onPointerDown: requestEditor,
    onFocus: requestEditor,
    onClick,
    'aria-label': `Open ${workspace.name}, ${workspaceLocationLabel(workspace)}`,
  };
}
