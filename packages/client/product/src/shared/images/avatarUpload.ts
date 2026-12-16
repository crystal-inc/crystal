import { ORPCError } from '@orpc/client';
import type {
  PrepareAvatarInput,
  AvatarUploadTicket,
  ImageCrop,
} from '@repo/api-contracts';
import type { RequestAuthorization } from '@/features/auth/authSession';
import type { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';

export interface AvatarAttempt {
  operationId: string;
  bytes: Uint8Array;
  sha256: string;
  crop: ImageCrop;
  ticket?: AvatarUploadTicket;
}
export type AvatarStatus = {
  state: 'pending' | 'published' | 'cancelled' | 'expired' | 'rejected';
};
export interface AvatarUploadDependencies<T extends AvatarStatus> {
  api: {
    prepare(
      input: PrepareAvatarInput,
      options: { signal: AbortSignal },
    ): Promise<AvatarUploadTicket>;
    status(
      input: { operationId: string },
      options: { signal: AbortSignal },
    ): Promise<T>;
    finalize(
      input: { operationId: string; crop: ImageCrop },
      options: { signal: AbortSignal },
    ): Promise<T>;
  };
  busyErrorCode?: string;
  conflictErrorCode?: string;
  upload: typeof uploadStagedBytes;
  getAuthorization(): Promise<RequestAuthorization>;
  apiBaseUrl: string;
  onStage?(stage: 'uploading' | 'finalizing' | 'reconciling'): void;
}
function requirePending(
  status: AvatarStatus,
  conflictErrorCode = 'AVATAR_CONFLICT',
): void {
  if (status.state !== 'pending')
    throw new ORPCError(conflictErrorCode, {
      status: 409,
      message: 'This photo operation has ended. Choose another photo.',
    });
}
export async function uploadAvatar<T extends AvatarStatus>(
  attempt: AvatarAttempt,
  deps: AvatarUploadDependencies<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  if (attempt.ticket) {
    const status = await deps.api.status(
      { operationId: attempt.operationId },
      { signal },
    );
    if (status.state === 'published') return status;
    requirePending(status, deps.conflictErrorCode);
  } else {
    attempt.ticket = await deps.api.prepare(
      {
        operationId: attempt.operationId,
        byteLength: attempt.bytes.byteLength,
        sha256: attempt.sha256,
      },
      { signal },
    );
  }
  const ticket = attempt.ticket;
  const url = new URL(ticket.url, deps.apiBaseUrl);
  if (
    url.origin !== new URL(deps.apiBaseUrl).origin ||
    !/^\/rpc\/uploads\/staged-[A-Za-z0-9-]+$/.test(url.pathname) ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid photo upload destination');
  deps.onStage?.('uploading');
  await deps.upload({
    url: url.toString(),
    bytes: attempt.bytes,
    maxBodyBytes: ticket.capabilities.maxBodyBytes,
    creationWithUpload: ticket.capabilities.creationWithUpload,
    getAuthorization: deps.getAuthorization,
    signal,
  });
  signal.throwIfAborted();
  deps.onStage?.('finalizing');
  try {
    const status = await deps.api.finalize(
      { operationId: attempt.operationId, crop: attempt.crop },
      { signal },
    );
    if (status.state !== 'published')
      requirePending(status, deps.conflictErrorCode);
    return status;
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof ORPCError &&
      error.status < 500 &&
      error.code !== (deps.busyErrorCode ?? 'AVATAR_BUSY')
    )
      throw error;
    deps.onStage?.('reconciling');
    const status = await deps.api.status(
      { operationId: attempt.operationId },
      { signal },
    );
    if (status.state === 'published') return status;
    requirePending(status, deps.conflictErrorCode);
    throw error;
  }
}
