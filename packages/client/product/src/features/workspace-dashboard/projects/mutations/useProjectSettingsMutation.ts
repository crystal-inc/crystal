import { useNavigation } from '@/navigation/RouterProvider';
import { indexAfter, indexBefore, indexBetween } from '@repo/engine/scene';
import type { Project } from '@repo/workspace';
import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
  createHostedCatalogApi,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
import { type ProjectAccess, type ProjectRecord } from '@repo/api-contracts';
export function useProjectSettingsMutation({
  project,
  name,
  description,
  position,
  readPosition,
  policy,
  alive,
  onClose,
}: {
  project: ProjectRecord;
  name: string;
  description: string;
  position: string;
  readPosition(): Promise<{
    project: ProjectRecord;
    projects: readonly Project[];
  }>;
  policy: ProjectAccess;
  alive: { current: boolean };
  onClose(): void;
}) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const { captureNavigation } = useNavigation();
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (!hosted) throw new Error('Project unavailable');
      hosted.scope.assertActive();
      if (!alive.current) throw new Error('Project settings ended');
      const navigate = captureNavigation();
      let sortKey = project.sortKey;
      let current = project;
      if (position !== 'current') {
        const fresh = await readPosition();
        hosted.scope.assertActive();
        if (!alive.current || !fresh.project.capabilities.canEdit)
          throw new Error('Project settings ended');
        current = fresh.project;
        const siblings = fresh.projects
          .filter(
            (p) =>
              p.id !== current.id &&
              p.teamId === current.teamId &&
              p.trashedAt === null,
          )
          .toSorted((a, b) =>
            a.sortKey < b.sortKey
              ? -1
              : a.sortKey > b.sortKey
                ? 1
                : a.id.localeCompare(b.id),
          );
        for (let index = 1; index < siblings.length; index++) {
          if (siblings[index - 1]!.sortKey >= siblings[index]!.sortKey)
            throw new Error('Project position changed');
        }
        let at: number;
        if (position === 'first') at = 0;
        else if (position === 'last') at = siblings.length;
        else if (position.startsWith('after:')) {
          const index = siblings.findIndex((p) => p.id === position.slice(6));
          if (index < 0) throw new Error('Project position changed');
          at = index + 1;
        } else throw new Error('Invalid project position');
        const before = siblings[at - 1]?.sortKey ?? null;
        const after = siblings[at]?.sortKey ?? null;
        if (before !== null && after !== null && before >= after)
          throw new Error('Project position changed');
        sortKey =
          before === null
            ? indexBefore(after)
            : after === null
              ? indexAfter(before)
              : indexBetween(before, after);
      }
      const api = createHostedCatalogApi(
        hosted.scope,
        hosted.links.capture({ kind: 'project', id: project.id }),
      );
      const updated = await api.catalog.projects.update(
        {
          projectId: project.id,
          ...(current.capabilities.canEdit
            ? { name: name.trim(), description: description || null, sortKey }
            : {}),
          ...(current.capabilities.canManageAccess &&
          policy !== current.teamAccess
            ? { teamAccess: policy }
            : {}),
        },
        { signal: hosted.scope.signal },
      );
      hosted.scope.assertActive();
      if (alive.current) {
        onClose();
        if (!updated.capabilities.canView) navigate({ screen: 'dashboard' });
      }
      await client.invalidate();
      hosted.scope.assertActive();
    },
  });
  return mutation;
}
