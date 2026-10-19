import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceQuery,
  createHostedCatalogApi,
  collectResourcePages,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';
import {
  type ResourceRef,
  type TransferDestination,
} from '@repo/api-contracts';
import { createHostedMoveDestinations } from '../../shared/createHostedMoveDestinations';
export function useResourceTransferQueries(
  resource: ResourceRef,
  sourceOrigin?: ResourceOrigin,
) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const source = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['transfer-source', hosted?.scope.key, resource],
    enabled: active && resource.kind !== 'team',
    queryFn: async ({ signal }) => {
      if (!hosted || resource.kind === 'team')
        throw new Error('Transfer unavailable');
      const api = createHostedCatalogApi(hosted.scope, sourceOrigin);
      const value =
        resource.kind === 'workspace'
          ? await api.catalog.workspaces.get(
              { workspaceId: resource.id },
              { signal },
            )
          : await api.catalog.projects.get(
              { projectId: resource.id },
              { signal },
            );
      hosted.scope.assertActive();
      return value;
    },
  });
  const destinations = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['transfer-destinations', hosted?.scope.key, resource],
    enabled:
      active && !source.isError && !!source.data?.capabilities.canTransfer,
    queryFn: async ({ signal }) => {
      if (!hosted) throw new Error('Transfer unavailable');
      const teams = await hosted.api.teams.list({}, { signal });
      const result: {
        key: string;
        label: string;
        destination: TransferDestination;
      }[] =
        resource.kind === 'workspace'
          ? [
              {
                key: 'draft',
                label: 'Personal Drafts',
                destination: { kind: 'draft' },
              },
            ]
          : [];
      if (resource.kind === 'project')
        result.push(
          ...teams
            .filter(
              (t) =>
                t.capabilities.canCreateChild &&
                (t.role === 'owner' || t.role === 'admin'),
            )
            .map((t) => ({
              key: `team:${t.id}`,
              label: t.name,
              destination: { kind: 'team' as const, teamId: t.id },
            })),
        );
      else {
        const groups = await Promise.all([
          ...teams.map((team) =>
            collectResourcePages((after) =>
              hosted.api.catalog.projects.list(
                { teamId: team.id, page: { after, limit: 100 } },
                { signal },
              ),
            ),
          ),
          collectResourcePages((after) =>
            hosted.api.catalog.projects.list(
              { kind: 'shared-with-me', page: { after, limit: 100 } },
              { signal },
            ),
          ),
        ]);
        result.splice(
          0,
          result.length,
          ...createHostedMoveDestinations(teams, groups.flat()),
        );
      }
      hosted.scope.assertActive();
      return result;
    },
  });
  return { source, destinations };
}
export function useKnownTransferProject(knownOrigin?: ResourceOrigin) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const knownProject = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    key: ['transfer-known-project', hosted?.scope.key, knownOrigin],
    enabled: active && !!knownOrigin,
    queryFn: async ({ signal }) => {
      if (!hosted || !knownOrigin) throw new Error('Project unavailable');
      const project = await createHostedCatalogApi(
        hosted.scope,
        knownOrigin,
      ).catalog.projects.get(
        { projectId: knownOrigin.resource.id },
        { signal },
      );
      hosted.scope.assertActive();
      if (!project.capabilities.canCreateChild)
        throw new Error('Project does not allow creating files');
      return project;
    },
  });
  return knownProject;
}
export function useResourceTransferPreview({
  resource,
  sourceOrigin,
  targetOrigin,
  selected,
  destination,
  review,
  source,
}: {
  resource: ResourceRef;
  sourceOrigin?: ResourceOrigin;
  targetOrigin?: ResourceOrigin;
  selected: string;
  destination?: TransferDestination;
  review: boolean;
  source: ReturnType<typeof useResourceTransferQueries>['source'];
}) {
  const { hosted, queryOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const preview = useWorkspaceCatalogResourceQuery({
    ...queryOptions,
    staleTime: 0,
    key: [
      'transfer-preview',
      hosted?.scope.key,
      resource,
      selected,
      targetOrigin,
    ],
    enabled:
      active &&
      review &&
      !!destination &&
      !source.isError &&
      !!source.data?.capabilities.canTransfer,
    queryFn: async ({ signal }) => {
      if (!hosted || !destination) throw new Error('Choose a destination');
      const value = await createHostedCatalogApi(
        hosted.scope,
        sourceOrigin,
        targetOrigin,
      ).catalog.transfers.preview({ resource, destination }, { signal });
      hosted.scope.assertActive();
      return value;
    },
  });
  return preview;
}
