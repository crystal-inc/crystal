import { z } from 'zod';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import {
  createAuthorizedFetch,
  type SendRequest,
} from '@/features/auth/authorizedFetch';

const probeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('missing') }),
  z.object({
    status: z.literal('existing'),
    generation: z.number().int().positive(),
  }),
]);

/** Probing document identity never captures or transmits local document bytes. */
export function createDocumentProbe(input: {
  baseUrl: string;
  session: RpcSessionAuthority;
  getAccountId(): string | null;
  fetch?: SendRequest;
  captureHeaders?(workspaceId: string): Record<string, string>;
}) {
  return async (workspaceId: string, signal: AbortSignal) => {
    const headers = input.captureHeaders?.(workspaceId);
    const accountId = input.getAccountId();
    const assertAccount = () => {
      signal.throwIfAborted();
      if (!accountId || accountId !== input.getAccountId())
        throw new Error('The upload account changed.');
    };
    // Fenced again right before each send: authorizing may wait on a rotation.
    const fetch = createAuthorizedFetch(input.session, {
      fetch: input.fetch,
      beforeSend: assertAccount,
    });
    assertAccount();
    const response = await fetch(
      new URL(
        `/rpc/documents/${encodeURIComponent(workspaceId)}/probe`,
        input.baseUrl,
      ),
      { signal, headers },
    );
    assertAccount();
    const payload: unknown = await response.json().catch(() => null);
    assertAccount();
    if (!response.ok) {
      throw Object.assign(
        new Error('Could not connect this document. Please retry.'),
        { status: response.status },
      );
    }
    return probeSchema.parse(payload);
  };
}
