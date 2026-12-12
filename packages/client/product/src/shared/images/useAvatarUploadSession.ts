import { useRef, useState } from 'react';
import { ORPCError } from '@orpc/client';
import { sha256Async } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import type { ImageCrop } from '@repo/api-contracts';
import type { RequestAuthorization } from '@/features/auth/authSession';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';
import { getClientHost } from '@/platform';
import {
  uploadAvatar,
  type AvatarAttempt,
  type AvatarStatus,
  type AvatarUploadDependencies,
} from './avatarUpload';
import { AvatarImageSelectionError, pickAvatarImage } from './pickAvatarImage';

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

/** Whose photo is changing, and how that owner's avatar operations are reached. */
export interface AvatarUploadTarget<T extends AvatarStatus> {
  /** The owner the photo belongs to now, or `null` when there is none (signed out, scope ended). */
  owner(): string | null;
  /** Calls `listener` whenever the owner may have changed. */
  subscribeOwner(listener: () => void): () => void;
  api: AvatarUploadDependencies<T>['api'] & {
    cancel(
      input: { operationId: string },
      options: { signal: AbortSignal },
    ): Promise<T>;
  };
  apiBaseUrl: string;
  getAuthorization(): Promise<RequestAuthorization>;
  /** Shows the published photo. */
  refresh(): Promise<unknown>;
  errorCodes: {
    busy: string;
    conflict: string;
    incomplete: string;
    /** A cancel answered with this code confirms there is no operation left to roll back. */
    notFound?: string;
  };
  copy: {
    /** A non-retryable failure that is not a rejected image. */
    ended: string;
    /** The picker failed for a reason it did not describe itself. */
    pickerFailure: string;
  };
  /** Cancel after a non-retryable failure closes the editor without asking the server. */
  closeOnFatalCancel?: boolean;
}

interface Selection {
  generation: number;
  owner: string;
  controller: AbortController;
  file?: File;
  attempt?: AvatarAttempt;
  busy: boolean;
}

/** Owns one bounded source and one durable operation until confirmed publication/cancellation. */
export function useAvatarUploadSession<T extends AvatarStatus>(
  target: AvatarUploadTarget<T>,
) {
  const [state, setState] = useState<AvatarUiState>({ stage: 'idle' });
  const selected = useRef<Selection | null>(null);
  const generation = useRef(0);
  const guard = (value: Selection) => {
    value.controller.signal.throwIfAborted();
    if (selected.current !== value || target.owner() !== value.owner)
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
  const close = () => {
    selected.current = null;
    setState({ stage: 'idle' });
  };
  useMountEffect(() => {
    const unsubscribe = target.subscribeOwner(() => {
      const value = selected.current;
      if (value && target.owner() !== value.owner) {
        value.controller.abort();
        close();
      }
    });
    return () => {
      unsubscribe();
      selected.current?.controller.abort();
      selected.current = null;
    };
  });
  const photoError = (error: unknown) => {
    const { busy, incomplete } = target.errorCodes;
    if (
      error instanceof ORPCError &&
      error.status < 500 &&
      error.code !== busy &&
      error.code !== incomplete
    ) {
      return {
        error:
          error.status === 400
            ? 'This photo could not be processed. Choose another JPEG, PNG or WebP.'
            : target.copy.ended,
        retryable: false,
      };
    }
    return {
      error: 'Could not save your photo. Retry or cancel to check its status.',
      retryable: true,
    };
  };
  const finish = async (value: Selection, result: T) => {
    guard(value);
    if (result.state === 'pending')
      throw new Error('Photo processing is still pending');
    if (result.state === 'published') {
      await target.refresh();
      guard(value);
    }
    close();
  };
  const fail = (value: Selection, error: unknown) => {
    if (selected.current !== value || value.controller.signal.aborted) return;
    try {
      guard(value);
    } catch {
      return;
    }
    const failure = photoError(error);
    show(value, 'error', failure.error, failure.retryable);
  };
  const changePhoto = async () => {
    if (selected.current) return;
    const owner = target.owner();
    if (owner === null) return;
    const value: Selection = {
      generation: ++generation.current,
      owner,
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
        close();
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
              : target.copy.pickerFailure,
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
        const sha256 = await sha256Async(buffer);
        guard(value);
        value.attempt = {
          operationId: crypto.randomUUID(),
          bytes: new Uint8Array(buffer),
          sha256,
          crop,
        };
      }
      const result = await uploadAvatar(
        value.attempt,
        {
          api: target.api,
          upload: uploadStagedBytes,
          busyErrorCode: target.errorCodes.busy,
          conflictErrorCode: target.errorCodes.conflict,
          apiBaseUrl: target.apiBaseUrl,
          getAuthorization: async () => {
            guard(value);
            const auth = await target.getAuthorization();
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
    if (
      target.closeOnFatalCancel &&
      state.stage === 'error' &&
      !state.retryable
    ) {
      close();
      return;
    }
    // Cancellation has its own request lifetime: aborting the transfer cannot confirm a rollback.
    const value: Selection = {
      ...previous,
      controller: new AbortController(),
      busy: true,
    };
    selected.current = value;
    if (!value.attempt) {
      close();
      return;
    }
    show(value, 'reconciling');
    const request = {
      input: { operationId: value.attempt.operationId },
      options: { signal: value.controller.signal },
    };
    try {
      let result: T;
      try {
        result = await target.api.cancel(request.input, request.options);
      } catch (error) {
        if (!(error instanceof ORPCError)) throw error;
        if (error.code === target.errorCodes.notFound) {
          // A lost prepare response may leave no operation. The aborted transfer
          // cannot finalize it; confirmed absence is safe to abandon.
          guard(value);
          close();
          return;
        }
        if (error.code !== target.errorCodes.busy) throw error;
        result = await target.api.status(request.input, request.options);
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
