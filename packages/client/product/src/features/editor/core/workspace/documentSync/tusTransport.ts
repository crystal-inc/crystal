import type { HttpStack } from 'tus-js-client';
import { z } from 'zod';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import { uploadStagedBytes } from '@/features/uploads/uploadStagedBytes';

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
  fetch?: typeof globalThis.fetch;
  httpStack?: HttpStack;
}): TusTransport {
  const base = new URL(input.baseUrl);
  let cached: {
    sessionId: string;
    value: Promise<z.infer<typeof capabilitiesSchema>>;
  } | null = null;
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
        const token = async () => {
          assertSession();
          const csrf = await input.session.getCsrfToken();
          assertSession();
          return csrf;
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
        if (!cached || cached.sessionId !== sessionId) {
          const value = (async () => {
            const csrf = await token();
            const response = await (input.fetch ?? globalThis.fetch)(
              new URL('/rpc/uploads/capabilities', base),
              {
                credentials: 'include',
                signal,
                headers: { 'x-crystal-csrf': csrf },
              },
            );
            if (!response.ok)
              throw Object.assign(
                new Error('Could not read upload capabilities.'),
                { status: response.status },
              );
            return capabilitiesSchema.parse(await response.json());
          })();
          cached = { sessionId: sessionId!, value };
          void value.catch(() => {
            if (cached?.value === value) cached = null;
          });
        }
        const capabilities = await cached.value;
        assertSession();
        if (record.bytes.byteLength > capabilities.maxDocumentBytes)
          throw Object.assign(
            new Error('This document is too large to sync.'),
            { code: 'DOCUMENT_TOO_LARGE' },
          );
        await uploadStagedBytes({
          url: url.href,
          bytes: record.bytes,
          maxBodyBytes: capabilities.maxBodyBytes,
          creationWithUpload: capabilities.creationWithUpload,
          getCsrfToken: token,
          signal,
          httpStack: input.httpStack,
        });
        assertSession();
        return { uploadId };
      };
      const promise = run()
        .catch((error: unknown) => {
          if (
            error &&
            typeof error === 'object' &&
            'status' in error &&
            error.status === 401
          )
            input.session.invalidate();
          throw error;
        })
        .finally(() => active.delete(record.operationId));
      active.set(record.operationId, promise);
      return promise;
    },
  };
}
