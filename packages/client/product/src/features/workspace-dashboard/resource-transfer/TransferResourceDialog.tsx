import {
  useResourceTransferQueries,
  useKnownTransferProject,
  useResourceTransferPreview,
} from './queries/useResourceTransferQueries';
import { useResourceTransferMutation } from './mutations/useResourceTransferMutation';
import {
  type ResourceOrigin,
  parseResourceLink,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';

import {
  resourceIdSchema,
  type ResourceRef,
  type TransferDestination,
  type TransferImpact,
} from '@repo/api-contracts';

import { useRef, useState } from 'react';

import { useMountEffect } from '@repo/shared/react';

import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';

import { useSharingScopeActive } from '@/features/sharing/queries/useResourceSharing';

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
  const { hosted } = useWorkspaceCatalog();
  const active = useSharingScopeActive(hosted);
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
  const { source, destinations } = useResourceTransferQueries(
    resource,
    sourceOrigin,
  );

  const knownProject = useKnownTransferProject(knownOrigin);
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
        const link = parseResourceLink(url);
        if (link?.resource.kind !== 'project')
          throw new Error('Invalid project URL');
        id = link.resource.id;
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

  const preview = useResourceTransferPreview({
    resource,
    sourceOrigin,
    targetOrigin,
    selected,
    destination,
    review,
    source,
  });
  const transfer = useResourceTransferMutation({
    resource,
    sourceOrigin,
    targetOrigin,
    destination,
    preview,
    source,
    targetBusy,
    alive,
    setChanged,
    onTransferred,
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
