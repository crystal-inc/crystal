import {
  useHostedCatalogCommands,
  useWorkspaceCatalogResourceCache,
  createHostedCatalogApi,
  parseResourceLink,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useState } from 'react';
import { getClientHost } from '@/platform';
import { sharingQueryKeys } from '../queries/useResourceSharing';
import {
  type AccessLevel,
  type ApiContractClient,
  type ContentResourceRef,
  type ResourceLink,
  type ResourceSharingDetails,
  type UpdateAudienceInput,
} from '@repo/api-contracts';

/** Each gesture belongs to one mounted resource and authenticated runtime. */
export function useSharingActions(resource: ContentResourceRef) {
  const { hosted } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const [copyState, setCopyState] = useState<{
    status: 'idle' | 'copying' | 'copied' | 'failed';
    link: string | null;
  }>({ status: 'idle', link: null });
  const commands = useHostedCatalogCommands({
    identity: `${hosted?.scope.key}:${resource.kind}:${resource.id}`,
    refreshOnFailure: true,
  });
  const { assertCurrent } = commands;
  const run = async <T>(
    command: (api: ApiContractClient['sharing']) => Promise<T>,
  ): Promise<T | null> => {
    if (commands.busy()) return null;
    setCopyState({ status: 'idle', link: null });
    return commands.run((runtime) =>
      command(
        createHostedCatalogApi(runtime.scope, runtime.links.capture(resource))
          .sharing,
      ),
    );
  };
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
      const target = parseResourceLink(url)?.resource;
      if (
        url.origin !== base.origin ||
        target?.kind !== resource.kind ||
        target.id !== resource.id ||
        url.hash
      )
        return null;
      return url.href;
    } catch {
      return null;
    }
  };
  const copyLink = async (link: ResourceLink): Promise<void> => {
    if (commands.busy()) return;
    const attempt = commands.begin();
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
      const state = client.getState<ResourceSharingDetails>(key);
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
    isPending: commands.isPending,
    error: commands.isError
      ? 'Access could not be updated. Your access may have changed. Refresh and try again.'
      : null,
    reset: commands.reset,
    cancel: () => {
      commands.cancel();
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
