import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import type { AccountDeletionRequest } from '@repo/api-contracts';
import { useAuthServices } from '@/features/auth/core/authServices';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { createAccountDeletionApi } from './accountDeletionApi';

export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { session } = useAuthServices();
  const identity = useSession();
  const api = useMemo(() => createAccountDeletionApi(session), [session]);
  const review = useQuery({
    queryKey: [
      'account-deletion-review',
      identity.status === 'authenticated' ? identity.principal.userId : null,
    ],
    queryFn: ({ signal }) => api.review(signal),
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const request = useMutation({
    mutationFn: (input: AccountDeletionRequest) => api.request(input),
  });
  const [consent, setConsent] = useState<ReadonlySet<string>>(new Set());
  const [deleteImmediately, setDeleteImmediately] = useState(false);
  const scope = review.data;
  const key = (kind: string, tenantId: string, id: string) =>
    JSON.stringify([kind, tenantId, id]);
  const selected = (kind: string, tenantId: string, id: string) =>
    consent.has(key(kind, tenantId, id));
  const toggle = (kind: string, tenantId: string, id: string) =>
    setConsent((previous) => {
      const next = new Set(previous),
        value = key(kind, tenantId, id);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  const blocked =
    !scope ||
    scope.teams.some(
      (item) =>
        item.requiresTransfer ||
        (item.memberCount === 1 &&
          (!item.canDelete || !selected('team', item.tenantId, item.teamId))),
    ) ||
    scope.documents.some(
      (item) =>
        item.requiresTransfer &&
        (!item.canDelete ||
          !selected('document', item.tenantId, item.documentId)),
    );
  const submit = () => {
    if (!scope || blocked || request.isPending) return;
    const documents: AccountDeletionRequest['documents'] = scope.documents.map(
      (item) => {
        const base = {
          tenantId: item.tenantId,
          documentId: item.documentId,
          scopeDigest: item.scopeDigest,
        };
        return item.canDelete &&
          (item.memberCount === 1 ||
            selected('document', item.tenantId, item.documentId))
          ? {
              ...base,
              action: 'delete',
              sharedDeletionConfirmed: item.memberCount > 1,
            }
          : { ...base, action: 'leave' };
      },
    );
    request.mutate({
      action: deleteImmediately ? 'delete_now' : 'schedule_deletion',
      teams: scope.teams.map((item) => ({
        tenantId: item.tenantId,
        teamId: item.teamId,
        action: item.memberCount === 1 ? 'delete' : 'leave',
      })),
      documents,
    });
  };
  return (
    <Dialog
      open
      onClose={() => {
        if (!request.isPending) onClose();
      }}
      ariaLabel='Delete account'
      className='w-[min(560px,calc(100vw-32px))] p-6'
    >
      <div className='flex max-h-[80vh] flex-col gap-4 overflow-y-auto'>
        <h2 className='text-title font-semibold text-foreground'>
          Delete account
        </h2>
        {request.isSuccess ? (
          <p role='status' className='text-label text-foreground-secondary'>
            Check your email to confirm this action. Your account stays active
            until you confirm.
          </p>
        ) : (
          <>
            <p className='text-label text-foreground-muted'>
              Confirmation disables your account and signs you out everywhere.
              You can restore it for 30 days. Afterwards your private data is
              permanently deleted; shared documents left to others stay
              available.
            </p>
            {review.isLoading ? (
              <p role='status'>Reviewing your account…</p>
            ) : null}
            {review.isError ? (
              <div className='flex flex-col gap-2'>
                <p role='alert'>
                  Couldn&apos;t review your account. No changes were made.
                </p>
                <Button onClick={() => void review.refetch()}>Try again</Button>
              </div>
            ) : null}
            {!review.isFetching
              ? scope?.teams.map((item) => (
                  <div
                    key={key('team', item.tenantId, item.teamId)}
                    className='text-label text-foreground-secondary'
                  >
                    {item.requiresTransfer ||
                    (item.memberCount === 1 && !item.canDelete) ? (
                      <p role='alert'>
                        Transfer ownership of team {item.teamId} to an active
                        member before deleting your account.
                      </p>
                    ) : item.memberCount === 1 ? (
                      <label className='flex items-start gap-2'>
                        <input
                          type='checkbox'
                          checked={selected('team', item.tenantId, item.teamId)}
                          disabled={request.isPending}
                          onChange={() =>
                            toggle('team', item.tenantId, item.teamId)
                          }
                        />
                        <span>
                          Delete team {item.teamId}. You are its only member.
                        </span>
                      </label>
                    ) : (
                      <p>
                        You will leave team {item.teamId}. Its other members
                        keep access.
                      </p>
                    )}
                  </div>
                ))
              : null}
            {!review.isFetching
              ? scope?.documents.map((item) => (
                  <div
                    key={key('document', item.tenantId, item.documentId)}
                    className='text-label text-foreground-secondary'
                  >
                    {item.canDelete && item.memberCount > 1 ? (
                      <label className='flex items-start gap-2'>
                        <input
                          type='checkbox'
                          checked={selected(
                            'document',
                            item.tenantId,
                            item.documentId,
                          )}
                          disabled={request.isPending}
                          onChange={() =>
                            toggle('document', item.tenantId, item.documentId)
                          }
                        />
                        <span>
                          Delete shared document {item.documentId}. All{' '}
                          {item.memberCount} members will lose access. Transfer
                          ownership instead to keep it.
                        </span>
                      </label>
                    ) : item.requiresTransfer ? (
                      <p role='alert'>
                        Transfer ownership of document {item.documentId} before
                        continuing.
                      </p>
                    ) : (
                      <p>
                        {item.canDelete && item.memberCount === 1
                          ? 'Private document to delete: '
                          : 'Shared document to keep: '}
                        {item.documentId}
                      </p>
                    )}
                  </div>
                ))
              : null}
            <label className='flex items-start gap-2 text-label text-foreground-secondary'>
              <input
                type='checkbox'
                checked={deleteImmediately}
                disabled={request.isPending}
                onChange={(event) => setDeleteImmediately(event.target.checked)}
              />
              <span>
                Skip the 30-day recovery period and permanently delete after
                email confirmation.
              </span>
            </label>
            {request.isError ? (
              <p role='alert' className='text-label text-danger'>
                Couldn&apos;t request deletion. The account or document access
                may have changed. Close this window and review again.
              </p>
            ) : null}
          </>
        )}
        <div className='flex justify-end gap-2'>
          <Button onClick={onClose} disabled={request.isPending}>
            {request.isSuccess ? 'Done' : 'Cancel'}
          </Button>
          {!request.isSuccess ? (
            <Button
              variant='destructive'
              disabled={blocked || request.isPending || review.isFetching}
              onClick={submit}
            >
              {request.isPending ? 'Sending…' : 'Send confirmation email'}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
