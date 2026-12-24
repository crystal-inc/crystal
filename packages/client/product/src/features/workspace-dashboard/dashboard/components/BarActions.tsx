import type { DashboardRoute } from '@/navigation/routes';
import { CollectionViewToggle } from '../../workspace-collection/view-mode/CollectionViewToggle';
import type { ProjectId } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useProjectSummary } from '../../projects/queries/useProjectSummary';
import { DashboardImportMenu } from './BarImportMenu';

/**
 * The route's own controls in the bar: Import (into the open project, else into Drafts), before it
 * on a page that lists files how they are shown. Home shows its files one way only.
 */
export function DashboardBarActions({ route }: { route: DashboardRoute }) {
  const listsFiles =
    route.screen !== 'team-settings' && route.screen !== 'dashboard';
  return (
    <>
      {listsFiles ? <CollectionViewToggle /> : null}
      {route.screen === 'project' ? (
        <ProjectImportMenu projectId={route.projectId} linkId={route.linkId} />
      ) : (
        <DashboardImportMenu />
      )}
    </>
  );
}

/** Import into the open project; held disabled until the project says where files go. */
function ProjectImportMenu({
  projectId,
  linkId,
}: {
  projectId: ProjectId;
  linkId?: string;
}) {
  const project = useProjectSummary(projectId, linkId);
  const { hosted } = useWorkspaceCatalog();
  return project ? (
    <DashboardImportMenu
      // A new catalog scope or link starts the importers afresh, as the page's did.
      key={JSON.stringify([hosted?.scope.key, projectId, linkId ?? null])}
      target={{
        location: project.location,
        origin: project.origin,
        label: project.name,
        allowed: project.canCreate,
        disabled: project.refreshing,
      }}
    />
  ) : null;
}
