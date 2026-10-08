import { useRef, useState } from 'react';
import { getClientHost } from '@/platform';
import { sharingQueryKeys } from '../queries/useResourceSharing';
import { useMountEffect } from '@repo/shared/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AccessLevel,
  ApiContractClient,
  ContentResourceRef,
  ResourceLink,
  ResourceSharingDetails,
  UpdateAudienceInput,
} from '@repo/api-contracts';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';

/** Each gesture belongs to one mounted resource and authenticated runtime. */
export function useSharingActions(resource: ContentResourceRef) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useQueryClient();
  const [copyState, setCopyState] = useState<{
    status: 'idle' | 'copying' | 'copied' | 'failed';
    link: string | null;
  }>({ status: 'idle', link: null });
  const alive = useRef(false);
  const generation = useRef(0);
  const pending = useRef<number | null>(null);
  const identity = `${hosted?.scope.key}:${resource.kind}:${resource.id}`;
  const current = useRef(identity);
  current.current = identity;
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
    };
  });
  const assertCurrent = (attempt: number) => {
    if (
      !alive.current ||
      attempt !== generation.current ||
      current.current !== identity
    )
      throw new DOMException('Sharing action ended.', 'AbortError');
    if (hosted?.version !== 2) throw new Error('Sharing is unavailable.');
    hosted.scope.assertActive();
  };
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: (command: () => Promise<unknown>) => command(),
  });
  async function run<T>(
    command: (api: ApiContractClient['sharing']) => Promise<T>,
  ): Promise<T | null> {
    if (pending.current !== null) return null;
    const attempt = ++generation.current;
    setCopyState({ status: 'idle', link: null });
    pending.current = attempt;
    let result: T | null = null;
    try {
      assertCurrent(attempt);
      const api = createHostedCatalogApi(
        hosted!.scope,
        hosted!.links.capture(resource),
      );
      await mutation.mutateAsync(async () => {
        assertCurrent(attempt);
        let value: T;
        try {
          value = await command(api.sharing);
        } catch (error) {
          assertCurrent(attempt);
          await client.invalidateQueries({
            queryKey: workspaceCatalogQueryKeys.all,
          });
          assertCurrent(attempt);
          throw error;
        }
        assertCurrent(attempt);
        await client.invalidateQueries({
          queryKey: workspaceCatalogQueryKeys.all,
        });
        assertCurrent(attempt);
        result = value;
      });
    } catch {
      /* The mutation owns actionable errors; obsolete results are discarded. */
    } finally {
      if (pending.current === attempt) pending.current = null;
    }
    return result;
  }
  const linkUrl = (link: ResourceLink | null): string | null => {
    if (
      !link ||
      link.resource.kind !== resource.kind ||
      link.resource.id !== resource.id
    )
      return null;
    const host = getClientHost();
    const configured = host.publicApplicationOrigin
      ? host.publicApplicationOrigin()
      : ['http:', 'https:'].includes(window.location.protocol)
        ? window.location.origin
        : null;
    if (!configured || !link.url.startsWith('/') || link.url.startsWith('//'))
      return null;
    try {
      const base = new URL(configured);
      if (
        !['http:', 'https:'].includes(base.protocol) ||
        base.username ||
        base.password ||
        base.pathname !== '/' ||
        base.search ||
        base.hash
      )
        return null;
      const url = new URL(link.url, base.origin);
      if (
        url.origin !== base.origin ||
        url.pathname !==
          `/${resource.kind}/${encodeURIComponent(resource.id)}` ||
        url.hash
      )
        return null;
      return url.href;
    } catch {
      return null;
    }
  };
  const copyLink = async (link: ResourceLink): Promise<void> => {
    if (pending.current !== null) return;
    const attempt = ++generation.current;
    const url = linkUrl(link);
    if (!url) {
      setCopyState({ status: 'failed', link: link.url });
      return;
    }
    const currentLink = () => {
      assertCurrent(attempt);
      const key = [
        ...sharingQueryKeys.resource(hosted?.scope.key, resource),
        'details',
      ];
      const state = client.getQueryState<ResourceSharingDetails>(key);
      const latest = state?.data?.sharing.link;
      if (
        state?.isInvalidated ||
        state?.fetchStatus !== 'idle' ||
        latest?.revision !== link.revision ||
        latest.url !== link.url ||
        linkUrl(latest) !== url
      )
        throw new DOMException('Sharing link changed.', 'AbortError');
    };
    try {
      currentLink();
      setCopyState({ status: 'copying', link: link.url });
      await navigator.clipboard.writeText(url);
      currentLink();
      setCopyState({ status: 'copied', link: link.url });
    } catch {
      try {
        currentLink();
        setCopyState({ status: 'failed', link: link.url });
      } catch {
        try {
          assertCurrent(attempt);
          setCopyState({ status: 'idle', link: null });
        } catch {
          /* Retired clipboard completions never publish status. */
        }
      }
    }
  };
  return {
    linkUrl,
    copyLink,
    copyStatus: (link: ResourceLink | null) =>
      copyState.link === link?.url ? copyState.status : 'idle',
    isPending: mutation.isPending,
    error: mutation.isError
      ? 'Access could not be updated. Your access may have changed. Refresh and try again.'
      : null,
    reset: mutation.reset,
    cancel: () => {
      generation.current++;
      pending.current = null;
      mutation.reset();
      setCopyState({ status: 'idle', link: null });
    },
    invite: (email: string, level: AccessLevel) =>
      run((api) => api.invitations.create({ resource, email, level })),
    resendInvite: (invitationId: string) =>
      run((api) => api.invitations.resend({ resource, invitationId })),
    cancelInvite: (invitationId: string) =>
      run((api) => api.invitations.cancel({ resource, invitationId })),
    grant: (userId: string, level: AccessLevel) =>
      run((api) => api.grant({ resource, userId, level })),
    revoke: (grantId: string) =>
      run((api) => api.revoke({ resource, grantId })),
    audience: (input: UpdateAudienceInput) =>
      run((api) => api.updateAudience(input)),
    link: (mode: ResourceLink['mode'], level: AccessLevel) =>
      run((api) => api.links.update({ resource, mode, level })),
    request: (level: AccessLevel) =>
      run((api) => api.accessRequests.create({ resource, level })),
    approve: (requestId: string) =>
      run((api) => api.accessRequests.approve({ resource, requestId })),
    deny: (requestId: string) =>
      run((api) => api.accessRequests.deny({ resource, requestId })),
  };
}
export type SharingActions = ReturnType<typeof useSharingActions>;
