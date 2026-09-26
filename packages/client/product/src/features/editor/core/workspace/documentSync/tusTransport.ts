import type { HttpStack } from 'tus-js-client';
import { z } from 'zod';
import { createCacheScope } from '@repo/shared';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import {
  createAuthorizedFetch,
  withSessionAuthorization,
  type SendRequest,
} from '@/features/auth/authorizedFetch';
import {
  StagedUploadError,
  uploadStagedBytes,
} from '@/features/uploads/uploadStagedBytes';

/** Structural projection: transport has no Yjs, document or commit dependency. */
type TransferRecord = Readonly<{
  accountId: string;
  operationId: string;
  bytes: Uint8Array;
  uploadUrl: string | null;
  uploadId: string | null;
}>;
export interface TusTransport {
  upload(
    record: TransferRecord,
    signal?: AbortSignal,
  ): Promise<{ uploadId: string }>;
}
const capabilitiesSchema = z.object({
  maxBodyBytes: z.number().int().positive().safe(),
  maxDocumentBytes: z.number().int().positive().safe(),
  creationWithUpload: z.boolean(),
});

export function createTusTransport(input: {
  baseUrl: string;
  session: RpcSessionAuthority;
  getAccountId(): string | null;
  getSessionId(): string | null;
  fetch?: SendRequest;
  httpStack?: HttpStack;
}): TusTransport {
  const base = new URL(input.baseUrl);
  // Owner: this transport, for its runtime's lifetime. Valid for one auth session (the key);
  // capacity one. A failed read retracts itself so the next upload asks again.
  const capabilities = createCacheScope().slot<{
    sessionId: string;
    value: Promise<z.infer<typeof capabilitiesSchema>>;
  } | null>(null);
  const active = new Map<string, Promise<{ uploadId: string }>>();
  return {
    upload(record, signal) {
      if (input.getAccountId() !== record.accountId)
        return Promise.reject(new Error('The upload account changed.'));
      const existing = active.get(record.operationId);
      if (existing) return existing;
      const run = async () => {
        const sessionId = input.getSessionId();
        const assertSession = () => {
          signal?.throwIfAborted();
          if (
            !sessionId ||
            input.getSessionId() !== sessionId ||
            input.getAccountId() !== record.accountId
          )
            throw new Error('Sign in to the account that owns this upload.');
        };
        assertSession();
        const uploadId = record.uploadId;
        if (!record.uploadUrl || !uploadId)
          throw new Error('The pending upload has no ticket.');
        const url = new URL(record.uploadUrl, base);
        if (
          url.origin !== base.origin ||
          url.pathname !== `/rpc/uploads/${uploadId}` ||
          url.search ||
          url.hash
        )
          throw new Error('The pending upload address is invalid.');
        let cached = capabilities.current;
        if (!cached || cached.sessionId !== sessionId) {
          const value = (async () => {
            const fetch = createAuthorizedFetch(input.session, {
              fetch: input.fetch,
              beforeSend: assertSession,
            });
            const response = await fetch(
              new URL('/rpc/uploads/capabilities', base),
              { signal },
            );
            if (!response.ok)
              throw Object.assign(
                new Error('Could not read upload capabilities.'),
                { status: response.status },
              );
            return capabilitiesSchema.parse(await response.json());
          })();
          cached = { sessionId: sessionId!, value };
          capabilities.current = cached;
          void value.catch(() => {
            if (capabilities.current?.value === value)
              capabilities.current = null;
          });
        }
        const limits = await cached.value;
        assertSession();
        if (record.bytes.byteLength > limits.maxDocumentBytes)
          throw Object.assign(
            new Error('This document is too large to sync.'),
            { code: 'DOCUMENT_TOO_LARGE' },
          );
        // Every request presents the credential current when it is sent, so a rotation during
        // a long upload is picked up. A 401 still resumes on the ticket (tus HEADs first) with
        // whatever the session answers — a refreshed bearer token rather than a sign-out.
        const denied = await withSessionAuthorization(
          input.session,
          () =>
            uploadStagedBytes({
              url: url.href,
              bytes: record.bytes,
              maxBodyBytes: limits.maxBodyBytes,
              creationWithUpload: limits.creationWithUpload,
              getAuthorization: async () => {
                assertSession();
                const current = await input.session.getRequestAuthorization();
                assertSession();
                return current;
              },
              signal,
              httpStack: input.httpStack,
            }).then(
              () => null,
              (error: unknown) => {
                if (error instanceof StagedUploadError && error.status === 401)
                  return error;
                throw error;
              },
            ),
          (outcome) => outcome !== null,
        );
        if (denied) throw denied;
        assertSession();
        return { uploadId };
      };
      const promise = run().finally(() => active.delete(record.operationId));
      active.set(record.operationId, promise);
      return promise;
    },
  };
}
