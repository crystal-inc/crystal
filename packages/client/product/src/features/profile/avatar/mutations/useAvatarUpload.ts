import { useRef, useState } from 'react';
import { ORPCError } from '@orpc/client';
import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import type { AvatarOperationStatus, ImageCrop } from '@repo/api-contracts';
import { getClientHost } from '@/platform';
import { apiClient } from '@/shared/api/client';
import { orpc } from '@/shared/api/orpc';
import { env } from '@/env';
import { useAuthServices } from '@/features/auth/core/authServices';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import { AvatarImageSelectionError, pickAvatarImage } from '../pickAvatarImage';
import { uploadAvatar, type AvatarAttempt } from '@/shared/images/avatarUpload';

type Stage = 'cropping' | 'uploading' | 'finalizing' | 'reconciling' | 'error';
export type AvatarUiState =
  | { stage: 'idle' | 'selecting'; error?: string }
  | {
      stage: Stage;
      file: File;
      generation: number;
      locked: boolean;
      error: string | null;
      retryable: boolean;
    };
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
    error.code !== 'AVATAR_BUSY' &&
    error.code !== 'AVATAR_UPLOAD_INCOMPLETE'
  ) {
    return {
      error:
        error.status === 400
          ? 'This photo could not be processed. Choose another JPEG, PNG or WebP.'
          : 'This photo operation has ended. Choose another photo.',
      retryable: false,
    };
  }
  return {
    error: 'Could not save your photo. Retry or cancel to check its status.',
    retryable: true,
  };
}

/** Owns one bounded source and one durable operation until confirmed publication/cancellation. */
export function useAvatarUpload() {
  const { session } = useAuthServices();
  const queryClient = useQueryClient();
  const [state, setState] = useState<AvatarUiState>({ stage: 'idle' });
  const selected = useRef<Selection | null>(null);
  const generation = useRef(0);
  const guard = (value: Selection) => {
    value.controller.signal.throwIfAborted();
    const snapshot = session.getSnapshot();
    if (
      selected.current !== value ||
      snapshot.status !== 'authenticated' ||
      snapshot.principal.userId !== value.owner
    )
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
    const unsubscribe = session.subscribe(() => {
      const value = selected.current;
      const snapshot = session.getSnapshot();
      if (
        value &&
        (snapshot.status !== 'authenticated' ||
          snapshot.principal.userId !== value.owner)
      ) {
        value.controller.abort();
        selected.current = null;
        setState({ stage: 'idle' });
      }
    });
    return () => {
      unsubscribe();
      selected.current?.controller.abort();
      selected.current = null;
    };
  });
  const finish = async (value: Selection, result: AvatarOperationStatus) => {
    guard(value);
    if (result.state === 'pending')
      throw new Error('Photo processing is still pending');
    if (result.state === 'published') {
      await queryClient.invalidateQueries({
        queryKey: orpc.profile.get.queryKey(),
      });
      guard(value);
    }
    selected.current = null;
    setState({ stage: 'idle' });
  };
  const fail = (value: Selection, error: unknown) => {
    if (selected.current === value && !value.controller.signal.aborted) {
      const failure = photoError(error);
      show(value, 'error', failure.error, failure.retryable);
    }
  };
  const changePhoto = async () => {
    if (selected.current) return;
    const snapshot = session.getSnapshot();
    if (snapshot.status !== 'authenticated') return;
    const value: Selection = {
      generation: ++generation.current,
      owner: snapshot.principal.userId,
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
            error instanceof AvatarImageSelectionError
              ? error.message
              : 'Could not open this photo. Please try again.',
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
          api: apiClient.profile.avatar,
          upload: uploadStagedBytes,
          apiBaseUrl: env.VITE_API_URL,
          getAuthorization: async () => {
            guard(value);
            const auth = await session.getRequestAuthorization();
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
      let result: AvatarOperationStatus;
      try {
        result = await apiClient.profile.avatar.cancel(
          { operationId: value.attempt.operationId },
          { signal: value.controller.signal },
        );
      } catch (error) {
        if (error instanceof ORPCError && error.code === 'AVATAR_NOT_FOUND') {
          // A lost prepare response may leave no operation. The aborted transfer
          // cannot finalize it; confirmed absence is safe to abandon.
          result = { state: 'cancelled' };
        } else if (error instanceof ORPCError && error.code === 'AVATAR_BUSY') {
          result = await apiClient.profile.avatar.status(
            { operationId: value.attempt.operationId },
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
