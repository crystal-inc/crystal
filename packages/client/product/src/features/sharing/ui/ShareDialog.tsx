import { useRef, useState, type MutableRefObject } from 'react';
import type {
  AccessLevel,
  ContentResourceRef,
  ResourceGrant,
  ResourceLink,
  ResourceRef,
  ResourceSharingDetails,
} from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { AccessSources } from './AccessSources';
import { ResourceInviteDialog } from './ResourceInviteDialog';
import { useResourceSharing } from '../queries/useResourceSharing';
import {
  useSharingActions,
  type SharingActions,
} from '../mutations/useSharingActions';

export function ShareDialog({
  resource,
  onClose,
  returnFocus,
}: {
  resource: ResourceRef;
  onClose(): void;
  returnFocus?: MutableRefObject<HTMLElement | null>;
}) {
  const { hosted } = useWorkspaceCatalog();
  if (resource.kind === 'team') return null;
  return (
    <ResourceShareDialog
      key={`${hosted?.scope.key}:${resource.kind}:${resource.id}`}
      resource={{ kind: resource.kind, id: resource.id }}
      onClose={onClose}
      returnFocus={returnFocus}
    />
  );
}
function ResourceShareDialog({
  resource,
  onClose,
  returnFocus,
}: {
  resource: ContentResourceRef;
  onClose(): void;
  returnFocus?: MutableRefObject<HTMLElement | null>;
}) {
  const query = useResourceSharing(resource);
  const actions = useSharingActions(resource);
  const close = () => {
    actions.cancel();
    onClose();
  };
  return (
    <Dialog
      open
      onClose={close}
      ariaLabel='Share'
      returnFocus={returnFocus}
      className='w-[520px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-48px)] overflow-y-auto p-5'
    >
      <header className='mb-4 flex items-center justify-between gap-3'>
        <h2 className='text-title font-semibold'>
          Share {resource.kind === 'workspace' ? 'file' : 'project'}
        </h2>
        <Button onClick={close}>Close</Button>
      </header>
      {!query.active ? (
        <p role='alert'>
          Sharing is unavailable for this session. Sign in again to continue.
        </p>
      ) : query.isPending ? (
        <p role='status'>Loading access…</p>
      ) : query.isError ? (
        <div className='flex flex-col gap-3'>
          <p role='alert'>
            Access details could not load. This resource may be unavailable to
            your account.
          </p>
          <Button onClick={() => void query.refetch()}>Retry sharing</Button>
        </div>
      ) : (
        <>
          <AccessSources sharing={query.data.sharing} />
          {query.data.sharing.access.capabilities.canManageAccess ? (
            <SharingControls
              key={
                query.data.sharing.access.capabilities.canManageAccess
                  ? 'manager'
                  : 'reader'
              }
              resource={resource}
              details={query.data}
              actions={actions}
              refreshing={query.isFetching}
              query={query}
            />
          ) : (
            <p className='mt-4 text-label text-foreground-muted'>
              Only people who can manage access can invite others or change
              sharing.
            </p>
          )}
        </>
      )}
      {actions.error && query.active ? (
        <div className='mt-3'>
          <p role='alert' className='text-label'>
            {actions.error}
          </p>
          <Button
            onClick={() => {
              actions.reset();
              void query.refetch();
            }}
          >
            Refresh access
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}
function SharingControls({
  resource,
  details,
  actions,
  refreshing,
  query,
}: {
  resource: ContentResourceRef;
  details: ResourceSharingDetails;
  actions: SharingActions;
  refreshing: boolean;
  query: ReturnType<typeof useResourceSharing>;
}) {
  const sharing = details.sharing;
  const personName = (userId: string) =>
    details.people.find((person) => person.userId === userId)?.displayName ??
    userId;
  const [inviting, setInviting] = useState(false);
  const inviteTrigger = useRef<HTMLButtonElement>(null);
  const disabled = actions.isPending || refreshing;
  return (
    <div className='mt-5 flex flex-col gap-5'>
      <section aria-label='People with access' className='flex flex-col gap-3'>
        <div className='flex items-center justify-between'>
          <h3 className='text-label font-semibold'>People with access</h3>
          <Button
            variant='primary'
            // Refreshing authority cannot retire the nested dialog's return target.
            aria-disabled={disabled || undefined}
            className='aria-disabled:cursor-not-allowed aria-disabled:opacity-40'
            onClick={(event) => {
              if (disabled) return;
              inviteTrigger.current = event.currentTarget;
              setInviting(true);
            }}
          >
            Invite by email
          </Button>
        </div>
        <p className='text-caption text-foreground-muted'>
          {resource.kind === 'workspace'
            ? 'File guests can access this file only.'
            : 'Project guests can access this project and its files.'}{' '}
          They do not join the team or gain its member directory.
        </p>
        {sharing.grants.length ? (
          <ul className='divide-y divide-border'>
            {sharing.grants.map((grant) => (
              <GrantRow
                key={`${grant.id}:${grant.level}`}
                grant={grant}
                name={personName(grant.userId)}
                actions={actions}
                disabled={disabled}
              />
            ))}
          </ul>
        ) : (
          <p className='text-label text-foreground-muted'>No direct grants.</p>
        )}
      </section>
      <section aria-label='Invitations' className='flex flex-col gap-2'>
        <h3 className='text-label font-semibold'>Invitations</h3>
        {sharing.invitations.length ? (
          <ul className='divide-y divide-border'>
            {sharing.invitations.map((invitation) => (
              <li
                key={invitation.id}
                className='flex flex-wrap items-center gap-2 py-2 text-label'
              >
                <span className='min-w-0 flex-1 break-all'>
                  {invitation.email}
                  <span className='block text-caption text-foreground-muted'>
                    {invitation.status} · Can {invitation.level}
                  </span>
                </span>
                {invitation.status === 'pending' ||
                invitation.status === 'expired' ? (
                  <>
                    <Button
                      disabled={disabled}
                      onClick={() => void actions.resendInvite(invitation.id)}
                    >
                      Resend
                    </Button>
                    <Button
                      disabled={disabled}
                      onClick={() => void actions.cancelInvite(invitation.id)}
                    >
                      Cancel invitation
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className='text-label text-foreground-muted'>
            No invitations yet.
          </p>
        )}
      </section>
      <section aria-label='Access requests' className='flex flex-col gap-2'>
        <h3 className='text-label font-semibold'>Access requests</h3>
        {query.requests.isPending ? (
          <p role='status'>Loading requests…</p>
        ) : query.requests.isError ? (
          <>
            <p role='alert'>Access requests could not load.</p>
            <Button onClick={() => void query.requests.refetch()}>
              Retry requests
            </Button>
          </>
        ) : (
          <>
            {query.requests.data.items.length === 0 ? (
              <p className='text-label text-foreground-muted'>
                No access requests.
              </p>
            ) : (
              <ul className='divide-y divide-border'>
                {query.requests.data.items.map((request) => (
                  <li
                    key={request.id}
                    className='flex flex-wrap items-center gap-2 py-2 text-label'
                  >
                    <span className='min-w-0 flex-1'>
                      {personName(request.userId)}
                      <span className='block text-caption text-foreground-muted'>
                        {request.status} · Requests {request.level} access
                      </span>
                    </span>
                    {request.status === 'pending' ? (
                      <>
                        <Button
                          disabled={disabled || query.requests.isFetching}
                          onClick={() => void actions.approve(request.id)}
                        >
                          Approve
                        </Button>
                        <Button
                          disabled={disabled || query.requests.isFetching}
                          onClick={() => void actions.deny(request.id)}
                        >
                          Deny
                        </Button>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {query.hasPreviousRequests || query.requests.data.next ? (
              <div className='flex gap-2'>
                <Button
                  disabled={disabled || !query.hasPreviousRequests}
                  onClick={query.previousRequests}
                >
                  Previous requests
                </Button>
                <Button
                  disabled={disabled || !query.requests.data.next}
                  onClick={query.nextRequests}
                >
                  Next requests
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>
      {details.audience ? (
        <AudienceControls
          key={`${details.audience.kind}:${details.audience.access}`}
          resource={resource}
          audience={details.audience}
          actions={actions}
          disabled={disabled}
        />
      ) : null}
      <LinkControls
        key={`${sharing.link?.revision ?? 'new'}`}
        link={sharing.link}
        actions={actions}
        disabled={disabled}
      />
      {inviting ? (
        <ResourceInviteDialog
          returnFocus={inviteTrigger}
          canInvite={!refreshing}
          resource={resource}
          onClose={() => setInviting(false)}
        />
      ) : null}
    </div>
  );
}
function GrantRow({
  grant,
  name,
  actions,
  disabled,
}: {
  grant: ResourceGrant;
  name: string;
  actions: SharingActions;
  disabled: boolean;
}) {
  return (
    <li className='flex flex-wrap items-center gap-2 py-2 text-label'>
      <span className='min-w-0 flex-1 break-all'>{name}</span>
      <label className='sr-only' htmlFor={`grant-${grant.id}`}>
        Access for {name}
      </label>
      <select
        id={`grant-${grant.id}`}
        value={grant.level}
        disabled={disabled}
        onChange={(event) =>
          void actions.grant(
            grant.userId,
            event.target.value === 'edit' ? 'edit' : 'view',
          )
        }
        className='h-8 rounded-lg bg-app-control px-2'
      >
        <option value='view'>Can view</option>
        <option value='edit'>Can edit</option>
      </select>
      <Button
        aria-label={`Remove direct grant for ${name}`}
        disabled={disabled}
        onClick={() => void actions.revoke(grant.id)}
      >
        Remove grant
      </Button>
    </li>
  );
}
function LinkControls({
  link,
  actions,
  disabled,
}: {
  link: ResourceLink | null;
  actions: SharingActions;
  disabled: boolean;
}) {
  const [mode, setMode] = useState<ResourceLink['mode']>(
    link?.mode ?? 'restricted',
  );
  const [level, setLevel] = useState<AccessLevel>(link?.level ?? 'view');
  const url = actions.linkUrl(link);
  const copyState = actions.copyStatus(link);
  const changed = !link || link.mode !== mode || link.level !== level;
  return (
    <section
      aria-label='Link access'
      className='flex flex-col gap-3 border-t border-border pt-4'
    >
      <h3 className='text-label font-semibold'>Link access</h3>
      <label className='flex flex-col gap-1 text-label'>
        Who can open this link
        <select
          value={mode}
          disabled={disabled}
          onChange={(event) =>
            setMode(
              event.target.value === 'restricted'
                ? 'restricted'
                : 'any-authenticated-with-link',
            )
          }
          className='h-9 rounded-lg bg-app-control px-2'
        >
          <option value='restricted'>Invited people only, signed in</option>
          <option value='any-authenticated-with-link'>
            Anyone with the link, signed in
          </option>
        </select>
      </label>
      <label className='flex flex-col gap-1 text-label'>
        Link permission
        <select
          value={level}
          disabled={disabled}
          onChange={(event) =>
            setLevel(event.target.value === 'edit' ? 'edit' : 'view')
          }
          className='h-9 rounded-lg bg-app-control px-2'
        >
          <option value='view'>Can view</option>
          <option value='edit'>Can edit</option>
        </select>
      </label>
      <p className='text-caption text-foreground-muted'>
        Sign-in is always required. Changing link access replaces the old link.
        Edit links do not allow people to manage sharing.
      </p>
      <div className='flex flex-wrap gap-2'>
        <Button
          disabled={disabled || !changed}
          onClick={() => void actions.link(mode, level)}
        >
          Save link access
        </Button>
        <Button
          disabled={
            disabled || !link || changed || !url || copyState === 'copying'
          }
          onClick={() => {
            if (link) void actions.copyLink(link);
          }}
        >
          Copy link
        </Button>
      </div>
      {copyState === 'copied' ? (
        <p role='status' className='text-caption'>
          Link copied
        </p>
      ) : copyState === 'failed' ? (
        <p role='alert' className='text-caption'>
          Could not copy. Select and copy the link below.
        </p>
      ) : null}
      {link && !url ? (
        <p role='status' className='text-caption'>
          Copying links is unavailable in this app. Open this resource in the
          web app to copy its link.
        </p>
      ) : null}
      {url ? (
        <input
          readOnly
          aria-label='Current sharing link'
          value={url}
          className='w-full rounded-lg bg-app-control px-2 py-2 text-caption'
        />
      ) : null}
    </section>
  );
}

function AudienceControls({
  resource,
  audience,
  actions,
  disabled,
}: {
  resource: ContentResourceRef;
  audience: NonNullable<ResourceSharingDetails['audience']>;
  actions: SharingActions;
  disabled: boolean;
}) {
  const [value, setValue] = useState(audience.access);
  return (
    <section
      aria-label='Default access'
      className='flex flex-col gap-2 border-t border-border pt-4'
    >
      <label className='flex flex-col gap-1 text-label'>
        Default access
        <select
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            if (
              next === 'inherit' ||
              next === 'project-default' ||
              next === 'view' ||
              next === 'invited-only'
            )
              setValue(next);
          }}
          className='h-9 rounded-lg bg-app-control px-2'
        >
          {audience.kind === 'project' ? (
            <option value='inherit'>Inherit team access</option>
          ) : (
            <option value='project-default'>Inherit project access</option>
          )}
          <option value='view'>Team members can view</option>
          <option value='invited-only'>Invited people only</option>
        </select>
      </label>
      <p className='text-caption text-foreground-muted'>
        Direct project grants and team administrator access still apply to
        files.
      </p>
      <Button
        disabled={disabled || value === audience.access}
        onClick={() => {
          if (resource.kind === 'project' && value !== 'project-default')
            void actions.audience({ resource, access: value });
          if (resource.kind === 'workspace' && value !== 'inherit')
            void actions.audience({ resource, access: value });
        }}
      >
        Save default access
      </Button>
    </section>
  );
}
