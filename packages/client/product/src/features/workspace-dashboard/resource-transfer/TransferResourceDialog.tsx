import { resourceIdSchema } from '@repo/api-contracts';
import type { ResourceOrigin } from '@/features/workspace-catalog/resourceLinkContext';
import { createHostedMoveDestinations } from '../workspace-actions/move-workspace/destinations';
import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type {
  Page,
  ResourceRef,
  TransferDestination,
  TransferImpact,
} from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';

export async function collectResourcePages<T>(
  read: (after: string | null) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  do {
    const page = await read(after);
    items.push(...page.items);
    after = page.next;
    if (after && seen.has(after)) throw new Error('Repeated catalog cursor');
    if (after) seen.add(after);
  } while (after !== null);
  return items;
}
export function TransferResourceDialog(props: {
  resource: ResourceRef;
  onClose(): void;
  onTransferred(): void;
}) {
  const { hosted } = useWorkspaceCatalog();
  return (
    <TransferDialog
      key={`${hosted?.scope.key}:${props.resource.kind}:${props.resource.id}`}
      {...props}
    />
  );
}
function TransferDialog({
  resource,
  onClose,
  onTransferred,
}: {
  resource: ResourceRef;
  onClose(): void;
  onTransferred(): void;
}) {
  const { hosted, queryOptions, mutationOptions } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
  const client = useQueryClient();
  const alive = useRef(true);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  });
  const [sourceOrigin] = useState(() =>
    hosted && resource.kind !== 'team'
      ? hosted.links.capture({ kind: resource.kind, id: resource.id })
      : undefined,
  );
  const [knownInput, setKnownInput] = useState('');
  const [lookupError, setLookupError] = useState(false);
  const [knownOrigin, setKnownOrigin] = useState<ResourceOrigin>();
  const [selected, setSelected] = useState('');
  const [review, setReview] = useState(false);
  const [changed, setChanged] = useState(false);
  const source = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'transfer-source',
      hosted?.scope.key,
      resource,
    ],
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
  const destinations = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'transfer-destinations',
      hosted?.scope.key,
      resource,
    ],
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
  const knownProject = useQuery({
    ...queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'transfer-known-project',
      hosted?.scope.key,
      knownOrigin,
    ],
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
  const lookup = () => {
    setReview(false);
    setSelected('');
    setKnownOrigin(undefined);
    try {
      if (!hosted) return;
      const value = knownInput.trim();
      let id = value;
      if (value.includes('/')) {
        const url = new URL(value, window.location.origin);
        if (!['http:', 'https:'].includes(url.protocol))
          throw new Error('Invalid URL');
        const match = /^\/project\/([^/]+)$/.exec(url.pathname);
        if (!match) throw new Error('Invalid project URL');
        id = decodeURIComponent(match[1]!);
        hosted.links.remember(url.href);
      }
      resourceIdSchema.parse(id);
      const origin = hosted.links.capture({ kind: 'project', id });
      setKnownOrigin(origin);
      setSelected('known');
      setReview(false);
      setChanged(false);
      setLookupError(false);
    } catch {
      setLookupError(true);
    }
  };
  const destination: TransferDestination | undefined =
    selected === 'known' &&
    !knownProject.isError &&
    knownProject.data?.capabilities.canCreateChild
      ? { kind: 'project', projectId: knownProject.data.id }
      : destinations.data?.find((d) => d.key === selected)?.destination;
  const targetOrigin = selected === 'known' ? knownOrigin : undefined;
  const targetBusy =
    selected === 'known' && (knownProject.isFetching || knownProject.isError);

  const preview = useQuery({
    ...queryOptions,
    staleTime: 0,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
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
  const transfer = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (
        !hosted ||
        !destination ||
        !preview.data ||
        preview.isFetching ||
        targetBusy ||
        source.isFetching ||
        !source.data?.capabilities.canTransfer
      )
        throw new Error('Refresh the transfer preview');
      const expectedVersion = preview.data.authorizationVersion;
      hosted.scope.assertActive();
      try {
        const moved = await createHostedCatalogApi(
          hosted.scope,
          sourceOrigin,
          targetOrigin,
        ).catalog.transfers.commit(
          { resource, destination, expectedVersion },
          { signal: hosted.scope.signal },
        );
        hosted.scope.assertActive();
        if (targetOrigin?.linkId && resource.kind === 'workspace') {
          if (
            moved.id !== resource.id ||
            !('location' in moved) ||
            moved.location.kind !== 'project' ||
            moved.location.projectId !== targetOrigin.resource.id
          )
            throw new Error('Transfer receipt does not match its destination.');
          if (alive.current && moved.capabilities.canView)
            hosted.links.remember(
              new URL(
                `/workspace/${encodeURIComponent(moved.id)}?${new URLSearchParams({ linkId: targetOrigin.linkId })}`,
                hosted.scope.endpoint,
              ).href,
            );
        }
      } catch (error) {
        if (alive.current && !hosted.scope.signal.aborted) {
          setChanged(true);
          await client.invalidateQueries({
            queryKey: workspaceCatalogQueryKeys.all,
          });
        }
        throw error;
      }
      hosted.scope.assertActive();
      await client.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
      hosted.scope.assertActive();
      if (alive.current) onTransferred();
    },
  });
  const ready =
    active &&
    !targetBusy &&
    review &&
    !!preview.data &&
    !preview.isError &&
    !preview.isFetching &&
    !source.isError &&
    !source.isFetching &&
    !!source.data?.capabilities.canTransfer &&
    !destinations.isFetching &&
    !destinations.isError;
  return (
    <Dialog
      open
      onClose={onClose}
      ariaLabel='Transfer resource'
      className='w-[520px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-48px)] overflow-y-auto p-5'
    >
      <header className='mb-4 flex items-center justify-between'>
        <h2 className='text-title font-semibold'>
          Transfer {resource.kind === 'workspace' ? 'file' : 'project'}
        </h2>
        <Button onClick={onClose}>Close</Button>
      </header>
      {!active ? (
        <p role='alert'>Transfers are unavailable for this session.</p>
      ) : source.isPending ? (
        <p role='status'>Loading resource…</p>
      ) : source.isError ? (
        <p role='alert'>
          Resource unavailable.{' '}
          <Button onClick={() => void source.refetch()}>Retry</Button>
        </p>
      ) : !source.data.capabilities.canTransfer ? (
        <p role='alert'>
          You do not have permission to transfer this resource.
        </p>
      ) : (
        <>
          {destinations.isPending ? (
            <p role='status'>Loading destinations…</p>
          ) : destinations.isError ? (
            <p role='alert'>
              Destinations could not load.{' '}
              <Button onClick={() => void destinations.refetch()}>
                Retry destinations
              </Button>
            </p>
          ) : (
            <label className='flex flex-col gap-2 text-label'>
              Destination
              <select
                aria-label='Destination'
                className='rounded-lg border border-border bg-app-control p-2'
                value={selected}
                disabled={transfer.isPending}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setReview(false);
                  setChanged(false);
                  transfer.reset();
                }}
              >
                <option value=''>Choose a destination</option>
                {knownProject.data && !knownProject.isError ? (
                  <option value='known'>{knownProject.data.name}</option>
                ) : null}
                {destinations.data.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {resource.kind === 'workspace' ? (
            <div className='my-3 space-y-2'>
              <label className='flex flex-col gap-1 text-label'>
                Known project URL or ID
                <input
                  aria-label='Known project URL or ID'
                  className='rounded-lg border border-border bg-app-control p-2'
                  value={knownInput}
                  disabled={transfer.isPending}
                  onChange={(event) => setKnownInput(event.target.value)}
                />
              </label>
              <Button
                disabled={
                  !knownInput.trim() ||
                  transfer.isPending ||
                  knownProject.isFetching
                }
                onClick={lookup}
              >
                Look up project
              </Button>
              {knownProject.isFetching ? (
                <p role='status'>Checking project access…</p>
              ) : null}
              {lookupError || knownProject.isError ? (
                <p role='alert'>
                  This project could not be used. Check its link and current
                  access.
                </p>
              ) : null}
            </div>
          ) : null}
          <Button
            disabled={
              !destination ||
              transfer.isPending ||
              destinations.isFetching ||
              targetBusy
            }
            onClick={() => {
              setReview(true);
              setChanged(false);
              void preview.refetch();
            }}
          >
            Preview transfer
          </Button>
          {review && preview.isFetching ? (
            <p role='status'>Checking access changes…</p>
          ) : null}
          {review && preview.isError ? (
            <p role='alert'>
              Transfer preview unavailable.{' '}
              <Button onClick={() => void preview.refetch()}>
                Retry preview
              </Button>
            </p>
          ) : null}
          {changed ? (
            <p role='alert'>
              Access changed or the transfer was refused. Review the refreshed
              preview and confirm again.
            </p>
          ) : null}
          {ready && preview.data ? (
            <TransferImpactSummary impact={preview.data} />
          ) : null}
          <div className='mt-5 flex justify-end gap-2'>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant='primary'
              disabled={!ready || transfer.isPending}
              onClick={() => void transfer.mutateAsync().catch(() => undefined)}
            >
              {transfer.isPending ? 'Transferring…' : 'Confirm transfer'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
function TransferImpactSummary({ impact }: { impact: TransferImpact }) {
  const oldTeam = impact.from.kind === 'draft' ? null : impact.from.teamId;
  const labels = {
    owner: 'Personal ownership',
    admin: 'Team administrator access',
    'team-default': 'Team member default access',
    'project-grant': 'Inherited project grant',
    'file-grant': 'Direct file grant',
    link: 'Inherited link access',
  };
  return (
    <section
      aria-label='Transfer access changes'
      className='my-4 space-y-2 text-label'
    >
      {impact.newAdminTeamId && impact.newAdminTeamId !== oldTeam ? (
        <p>Team administrators will gain access</p>
      ) : impact.newAdminTeamId ? (
        <p>Team administrators keep their existing access.</p>
      ) : (
        <p>
          Personal Drafts are outside teams. Team administrators will not gain
          access.
        </p>
      )}
      {impact.lostSources.length ? (
        <ul>
          {impact.lostSources.map((s, i) => (
            <li key={`${s.kind}:${s.resource.id}:${i}`}>
              {s.kind === 'owner' && s.resource.kind === 'team'
                ? 'Access through team ownership'
                : labels[s.kind]}{' '}
              from {s.resource.kind} {s.resource.id} will be removed.
            </li>
          ))}
        </ul>
      ) : (
        <p>Your current access sources are unchanged.</p>
      )}
      <p>
        Direct grants kept: {impact.keptGrants.length}. File identity, content
        and history are preserved.
      </p>
    </section>
  );
}
