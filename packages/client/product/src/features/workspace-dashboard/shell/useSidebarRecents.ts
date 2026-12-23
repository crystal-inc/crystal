import type { WorkspaceSummary } from '@repo/workspace';
import { useCurrentTeam, useProjects } from '@/features/workspace-catalog';
import { useAllRecentWorkspaces } from '../shared/useAllRecentWorkspaces';
import { useSidebarRecentsStore } from './sidebarRecentsStore';

const RECENT_COUNT = 5;

export interface SidebarRecentFile {
  readonly id: string;
  readonly name: string;
  /** Where it is and when it was opened, which tells files of one name apart. */
  readonly detail: string;
}

/**
 * The files last opened, as the sidebar lists them, and whether they are unfolded there. In the
 * cloud (`cloud`) they come from many teams, and a project's name is not worth reading each list:
 * a project's file says only when it was opened.
 */
export function useSidebarRecents({ cloud }: { cloud: boolean }) {
  const expanded = useSidebarRecentsStore((state) => state.expanded);
  const toggle = useSidebarRecentsStore((state) => state.toggle);
  const recent = useAllRecentWorkspaces();
  const team = useCurrentTeam({ enabled: !cloud });
  const projects = useProjects(cloud ? null : (team.data?.id ?? null));
  const files = recent.data
    .slice(0, RECENT_COUNT)
    .map((file): SidebarRecentFile => ({
      id: file.id,
      name: file.name,
      detail: [placeName(file, projects.data ?? []), openedAt(file)]
        .filter(Boolean)
        .join(' · '),
    }));
  return { files, expanded, toggle };
}

function placeName(
  { location }: WorkspaceSummary,
  projects: readonly { id: string; name: string }[],
): string | undefined {
  if (location.kind === 'draft') return 'Drafts';
  return projects.find(({ id }) => id === location.projectId)?.name;
}

/** The time for a file opened today, else the day. */
function openedAt({ lastOpenedAt, updatedAt }: WorkspaceSummary): string {
  const opened = new Date(lastOpenedAt ?? updatedAt);
  return opened.toDateString() === new Date().toDateString()
    ? opened.toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      })
    : opened.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
