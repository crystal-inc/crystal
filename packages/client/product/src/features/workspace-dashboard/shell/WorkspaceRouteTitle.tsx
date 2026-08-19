import type { DashboardRoute } from '@/navigation/routes';
import { ProjectRouteTitle } from './route-title/ProjectRouteTitle';
import { RouteHeading } from './route-title/RouteHeading';

export function WorkspaceRouteTitle({ route }: { route: DashboardRoute }) {
  switch (route.screen) {
    case 'agent':
      return <RouteHeading>Agent</RouteHeading>;
    case 'recent':
      return <RouteHeading>Recent</RouteHeading>;
    case 'drafts':
      return <RouteHeading>Drafts</RouteHeading>;
    case 'projects':
      return <RouteHeading>All projects</RouteHeading>;
    case 'project':
      return <ProjectRouteTitle projectId={route.projectId} />;
  }
}
