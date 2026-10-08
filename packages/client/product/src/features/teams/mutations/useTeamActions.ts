import { useRef, useState } from 'react';
import { ORPCError } from '@orpc/client';
import { getClientHost } from '@/platform';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import { pickAvatarImage } from '@/features/profile/avatar/pickAvatarImage';
import type { AvatarUiState } from '@/features/profile/avatar/mutations/useAvatarUpload';
import { uploadAvatar, type AvatarAttempt } from '@/shared/images/avatarUpload';
import type { TeamAvatarOperationStatus, ImageCrop } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ApiContractClient,
  CreateTeamInvitationInput,
  UpdateTeamInput,
  UpdateTeamMemberRoleInput,
} from '@repo/api-contracts';
import type { TeamId } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { useNavigation } from '@/navigation/RouterProvider';

type TeamsApi = ApiContractClient['teams'];

/** Commands capture one hosted account lifetime. No local permission is granted optimistically. */
export function useTeamActions(teamId: string) {
  const avatar = useTeamAvatarUpload(teamId);
  const context = useWorkspaceCatalog();
  const { hosted } = context;
  const client = useQueryClient();
  const { captureNavigation } = useNavigation();
  const alive = useRef(false);
  const generation = useRef(0);
  const currentScope = useRef(hosted?.scope.key);
  currentScope.current = hosted?.scope.key;
  const pendingAttempt = useRef<number | null>(null);
  useMountEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current += 1;
    };
  });
  const assertCurrent = (attempt: number) => {
    if (
      !alive.current ||
      generation.current !== attempt ||
      currentScope.current !== hosted?.scope.key
    )
      throw new DOMException('Team action ended.', 'AbortError');
    if (!hosted || hosted.version !== 2)
      throw new Error('Team management is unavailable.');
    hosted.scope.assertActive();
  };
  const mutation = useMutation({
    ...context.mutationOptions,
    retry: false,
    mutationFn: async (command: () => Promise<unknown>) => command(),
  });
  const run = async <T>(
    command: (api: TeamsApi) => Promise<T>,
    complete?: (result: T, guard: () => void) => Promise<void>,
  ): Promise<T | null> => {
    if (pendingAttempt.current !== null) return null;
    const attempt = ++generation.current;
    pendingAttempt.current = attempt;
    let result: T | null = null;
    try {
      await mutation.mutateAsync(async () => {
        assertCurrent(attempt);
        const value = await command(hosted!.api.teams);
        assertCurrent(attempt);
        await client.invalidateQueries({
          queryKey: workspaceCatalogQueryKeys.all,
        });
        assertCurrent(attempt);
        if (complete) await complete(value, () => assertCurrent(attempt));
        assertCurrent(attempt);
        result = value;
      });
    } catch {
      // The mutation retains its actionable failure. Obsolete completions return no result.
    } finally {
      if (pendingAttempt.current === attempt) pendingAttempt.current = null;
    }
    return result;
  };
  return {
    avatar,
    isPending: mutation.isPending,
    error: mutation.isError
      ? 'The team could not be updated. Your access may have changed. Retry or refresh the team.'
      : null,
    reset: mutation.reset,
    cancel: () => {
      generation.current += 1;
      pendingAttempt.current = null;
      mutation.reset();
    },
    create: (name: string, idempotencyKey: string) => {
      const navigate = captureNavigation();
      return run(
        (api) => api.create({ name, idempotencyKey }),
        async (team, guard) => {
          guard();
          await context.catalog.setCurrentTeam(team.id as TeamId);
          guard();
          await client.invalidateQueries({
            queryKey: workspaceCatalogQueryKeys.all,
          });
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
          await client.invalidateQueries({
            queryKey: workspaceCatalogQueryKeys.all,
          });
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

type Stage = 'cropping' | 'uploading' | 'finalizing' | 'reconciling' | 'error';
interface Selection {
  generation: number;
  owner: string;
  controller: AbortController;
  file?: File;
  attempt?: AvatarAttempt;
  busy: boolean;
}
function photoError(error: unknown): { error: string; retryable: boolean } {
  if (
    error instanceof ORPCError &&
    error.status < 500 &&
    error.code !== 'TEAM_AVATAR_BUSY' &&
    error.code !== 'UPLOAD_INCOMPLETE'
  ) {
    return {
      error:
        error.status === 400
          ? 'This photo could not be processed. Choose another JPEG, PNG or WebP.'
          : 'This photo operation cannot continue. Cancel closes the editor; server cancellation has not been confirmed.',
      retryable: false,
    };
  }
  return {
    error: 'Could not save your photo. Retry or cancel to check its status.',
    retryable: true,
  };
}

/** Owns one bounded source and one durable operation until confirmed publication/cancellation. */
function useTeamAvatarUpload(teamId: string) {
  const { hosted } = useWorkspaceCatalog();
  const scope = hosted?.scope;
  const queryClient = useQueryClient();
  const [state, setState] = useState<AvatarUiState>({ stage: 'idle' });
  const selected = useRef<Selection | null>(null);
  const generation = useRef(0);
  const guard = (value: Selection) => {
    value.controller.signal.throwIfAborted();
    scope?.assertActive();
    if (!scope || selected.current !== value || scope.key !== value.owner)
      throw new DOMException('Photo selection ended', 'AbortError');
  };
  const show = (
    value: Selection,
    stage: Stage,
    error: string | null = null,
    retryable = true,
  ) => {
    guard(value);
    if (value.file)
      setState({
        stage,
        file: value.file,
        generation: value.generation,
        locked: !!value.attempt,
        error,
        retryable,
      });
  };
  useMountEffect(() => {
    const retire = () => {
      selected.current?.controller.abort();
      selected.current = null;
      setState({ stage: 'idle' });
    };
    scope?.signal.addEventListener('abort', retire);
    return () => {
      scope?.signal.removeEventListener('abort', retire);
      selected.current?.controller.abort();
      selected.current = null;
    };
  });
  const finish = async (
    value: Selection,
    result: TeamAvatarOperationStatus,
  ) => {
    guard(value);
    if (result.state === 'pending')
      throw new Error('Photo processing is still pending');
    if (result.state === 'published') {
      await queryClient.invalidateQueries({
        queryKey: workspaceCatalogQueryKeys.all,
      });
      guard(value);
    }
    selected.current = null;
    setState({ stage: 'idle' });
  };
  const fail = (value: Selection, error: unknown) => {
    if (selected.current === value && !value.controller.signal.aborted) {
      try {
        guard(value);
      } catch {
        return;
      }
      const failure = photoError(error);
      show(value, 'error', failure.error, failure.retryable);
    }
  };
  const changePhoto = async () => {
    if (selected.current) return;
    if (!hosted || hosted.version !== 2) return;
    hosted.scope.assertActive();
    const value: Selection = {
      generation: ++generation.current,
      owner: hosted.scope.key,
      controller: new AbortController(),
      busy: true,
    };
    selected.current = value;
    setState({ stage: 'selecting' });
    try {
      const file = await pickAvatarImage(
        getClientHost().files,
        value.controller.signal,
      );
      guard(value);
      if (!file) {
        selected.current = null;
        setState({ stage: 'idle' });
        return;
      }
      value.file = file;
      show(value, 'cropping');
    } catch (error) {
      if (selected.current === value && !value.controller.signal.aborted) {
        selected.current = null;
        setState({
          stage: 'idle',
          error:
            error instanceof Error
              ? error.message
              : 'Could not open this photo.',
        });
      }
    } finally {
      value.busy = false;
    }
  };
  const confirm = async (crop: ImageCrop) => {
    const value = selected.current;
    if (!value?.file || value.busy) return;
    value.busy = true;
    try {
      show(value, 'uploading');
      if (!value.attempt) {
        const buffer = await value.file.arrayBuffer();
        guard(value);
        const digest = await crypto.subtle.digest('SHA-256', buffer);
        guard(value);
        value.attempt = {
          operationId: crypto.randomUUID(),
          bytes: new Uint8Array(buffer),
          sha256: [...new Uint8Array(digest)]
            .map((byte) => byte.toString(16).padStart(2, '0'))
            .join(''),
          crop,
        };
      }
      const result = await uploadAvatar(
        value.attempt,
        {
          api: {
            prepare: (input, options) =>
              hosted!.api.teams.avatar.prepare({ ...input, teamId }, options),
            status: (input, options) =>
              hosted!.api.teams.avatar.status({ ...input, teamId }, options),
            finalize: (input, options) =>
              hosted!.api.teams.avatar.finalize({ ...input, teamId }, options),
          },
          upload: uploadStagedBytes,
          busyErrorCode: 'TEAM_AVATAR_BUSY',
          conflictErrorCode: 'TEAM_AVATAR_CONFLICT',
          apiBaseUrl: scope!.endpoint,
          getAuthorization: async () => {
            guard(value);
            const auth = await scope!.session.getRequestAuthorization();
            guard(value);
            return auth;
          },
          onStage: (stage) => show(value, stage),
        },
        value.controller.signal,
      );
      await finish(value, result);
    } catch (error) {
      fail(value, error);
    } finally {
      value.busy = false;
    }
  };
  const cancel = async () => {
    const previous = selected.current;
    if (!previous || state.stage === 'reconciling') return;
    if (state.stage === 'error' && !state.retryable) {
      previous.controller.abort();
      selected.current = null;
      setState({ stage: 'idle' });
      return;
    }
    previous.controller.abort();
    // Cancellation has its own request lifetime: aborting the transfer cannot confirm a rollback.
    const value: Selection = {
      ...previous,
      controller: new AbortController(),
      busy: true,
    };
    selected.current = value;
    if (!value.attempt) {
      selected.current = null;
      setState({ stage: 'idle' });
      return;
    }
    show(value, 'reconciling');
    try {
      let result: TeamAvatarOperationStatus;
      try {
        result = await hosted!.api.teams.avatar.cancel(
          { teamId, operationId: value.attempt.operationId },
          { signal: value.controller.signal },
        );
      } catch (error) {
        if (error instanceof ORPCError && error.code === 'TEAM_AVATAR_BUSY') {
          result = await hosted!.api.teams.avatar.status(
            { teamId, operationId: value.attempt.operationId },
            { signal: value.controller.signal },
          );
        } else throw error;
      }
      await finish(value, result);
    } catch (error) {
      fail(value, error);
    } finally {
      value.busy = false;
    }
  };
  return { state, changePhoto, confirm, cancel };
}
