import { z } from 'zod';
import type { RpcSessionAuthority } from '@/features/auth/authSession';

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
  fetch?: typeof globalThis.fetch;
}) {
  return async (workspaceId: string, signal: AbortSignal) => {
    const accountId = input.getAccountId();
    const assertAccount = () => {
      signal.throwIfAborted();
      if (!accountId || accountId !== input.getAccountId())
        throw new Error('The upload account changed.');
    };
    let proof = await input.session.getCsrfToken();
    const send = () => {
      assertAccount();
      return (input.fetch ?? globalThis.fetch)(
        new URL(
          `/rpc/documents/${encodeURIComponent(workspaceId)}/probe`,
          input.baseUrl,
        ),
        {
          credentials: 'include',
          signal,
          headers: { 'x-crystal-csrf': proof },
        },
      );
    };
    let response = await send();
    assertAccount();
    if (response.status === 401) {
      const current = await input.session.getCsrfToken().catch(() => null);
      assertAccount();
      if (current !== null && current !== proof) {
        proof = current;
        response = await send();
      }
    }
    assertAccount();
    const payload: unknown = await response.json().catch(() => null);
    assertAccount();
    if (!response.ok) {
      const error = z.object({ error: z.string() }).safeParse(payload);
      const forbidden =
        error.success && error.data.error === 'AUTH_REQUEST_FORBIDDEN';
      if (response.status === 401 || forbidden) {
        const current = await input.session.getCsrfToken().catch(() => null);
        assertAccount();
        if (current === null || current === proof) input.session.invalidate();
      }
      throw Object.assign(
        new Error('Could not connect this document. Please retry.'),
        { status: response.status },
      );
    }
    return probeSchema.parse(payload);
  };
}
