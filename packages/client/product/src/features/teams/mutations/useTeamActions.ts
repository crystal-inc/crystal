import {
  useHostedCatalogCommands,
  useWorkspaceCatalogResourceCache,
  useWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { useAvatarUploadSession } from '@/shared/images/useAvatarUploadSession';
import {
  type TeamAvatarOperationStatus,
  type ApiContractClient,
  type CreateTeamInvitationInput,
  type UpdateTeamInput,
  type UpdateTeamMemberRoleInput,
} from '@repo/api-contracts';

import { type TeamId } from '@repo/workspace';

import { useNavigation } from '@/navigation/RouterProvider';

type TeamsApi = ApiContractClient['teams'];

/** Commands capture one hosted account lifetime. No local permission is granted optimistically. */
export function useTeamActions(teamId: string) {
  const avatar = useTeamAvatarUpload(teamId);
  const context = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const { captureNavigation } = useNavigation();
  // Teams refresh only after a command succeeds; sharing also refreshes after a failure.
  const commands = useHostedCatalogCommands({
    identity: `${context.hosted?.scope.key}`,
    refreshOnFailure: false,
  });
  const run = <T>(
    command: (api: TeamsApi) => Promise<T>,
    complete?: (result: T, guard: () => void) => Promise<void>,
  ) => commands.run((hosted) => command(hosted.api.teams), complete);
  return {
    avatar,
    isPending: commands.isPending,
    error: commands.isError
      ? 'The team could not be updated. Your access may have changed. Retry or refresh the team.'
      : null,
    reset: commands.reset,
    cancel: commands.cancel,
    create: (name: string, idempotencyKey: string) => {
      const navigate = captureNavigation();
      return run(
        (api) => api.create({ name, idempotencyKey }),
        async (team, guard) => {
          guard();
          await context.catalog.setCurrentTeam(team.id as TeamId);
          guard();
          await client.invalidate();
          guard();
          navigate({ screen: 'team', teamId: team.id as TeamId });
        },
      );
    },
    update: (patch: Omit<UpdateTeamInput, 'teamId'>) =>
      run((api) => api.update({ ...patch, teamId })),
    setMember: (input: Omit<UpdateTeamMemberRoleInput, 'teamId'>) =>
      run((api) => api.members.updateRole({ ...input, teamId })),
    remove: (memberId: string) =>
      run((api) => api.members.remove({ teamId, memberId })),
    block: (memberId: string) =>
      run((api) => api.members.block({ teamId, memberId })),
    unblock: (memberId: string) =>
      run((api) => api.members.unblock({ teamId, memberId })),
    leave: () => {
      const navigate = captureNavigation();
      return run(
        (api) => api.leave({ teamId }),
        async (_result, guard) => {
          guard();
          await context.catalog.setCurrentTeam(null);
          guard();
          await client.invalidate();
          guard();
          navigate({ screen: 'drafts' });
        },
      );
    },
    transferOwnership: (successorId: string) =>
      run((api) => api.transferOwnership({ teamId, successorId })),
    invite: (input: Omit<CreateTeamInvitationInput, 'teamId'>) =>
      run((api) => api.invitations.create({ ...input, teamId })),
    resendInvite: (invitationId: string) =>
      run((api) => api.invitations.resend({ teamId, invitationId })),
    cancelInvite: (invitationId: string) =>
      run((api) => api.invitations.cancel({ teamId, invitationId })),
  };
}
export type TeamActions = ReturnType<typeof useTeamActions>;

/** Changes a Team's photo through the hosted account that opened it. */
function useTeamAvatarUpload(teamId: string) {
  const { hosted } = useWorkspaceCatalog();
  const cache = useWorkspaceCatalogResourceCache();
  const scope = hosted?.version === 2 ? hosted.scope : undefined;
  const teams = hosted?.api.teams;
  return useAvatarUploadSession<TeamAvatarOperationStatus>({
    owner: () => {
      try {
        scope?.assertActive();
      } catch {
        return null;
      }
      return scope?.key ?? null;
    },
    subscribeOwner: (listener) => {
      scope?.signal.addEventListener('abort', listener);
      return () => scope?.signal.removeEventListener('abort', listener);
    },
    api: {
      prepare: (input, options) =>
        teams!.avatar.prepare({ ...input, teamId }, options),
      status: (input, options) =>
        teams!.avatar.status({ ...input, teamId }, options),
      finalize: (input, options) =>
        teams!.avatar.finalize({ ...input, teamId }, options),
      cancel: (input, options) =>
        teams!.avatar.cancel({ ...input, teamId }, options),
    },
    apiBaseUrl: scope?.endpoint ?? '',
    getAuthorization: () => scope!.session.getRequestAuthorization(),
    refresh: () => cache.invalidate(),
    errorCodes: {
      busy: 'TEAM_AVATAR_BUSY',
      conflict: 'TEAM_AVATAR_CONFLICT',
      incomplete: 'UPLOAD_INCOMPLETE',
    },
    copy: {
      ended:
        'This photo operation cannot continue. Cancel closes the editor; server cancellation has not been confirmed.',
      pickerFailure: 'Could not open this photo.',
    },
    closeOnFatalCancel: true,
  });
}
