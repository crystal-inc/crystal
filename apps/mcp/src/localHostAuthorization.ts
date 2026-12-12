import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  localMcpHostAuthorizationSchema,
  localMcpHostScopeSchema,
  mcpHostBindingSchema,
  type LocalMcpHostAuthorization,
  type LocalMcpHostScope,
  type McpHostBinding,
} from '@repo/api-contracts/mcp-host/authority';
import { HostAccessError } from './access.js';

function validExpiry(expiresAt: number, now: number) {
  return (
    Number.isFinite(now) &&
    Number.isSafeInteger(expiresAt) &&
    expiresAt > now &&
    expiresAt - now <= 120_000
  );
}
function proof(
  credential: string,
  claims: LocalMcpHostAuthorization['claims'],
) {
  // Rebuild in fixed order, independent of incoming JSON property ordering.
  const { binding, scope, expiresAt } = claims;
  return createHmac('sha256', credential)
    .update(
      'crystal-mcp-local-host\n' +
        JSON.stringify({
          binding: {
            relayId: binding.relayId,
            hostId: binding.hostId,
            relayOrigin: binding.relayOrigin,
          },
          scope: {
            userId: scope.userId,
            sessionId: scope.sessionId,
            libraryId: scope.libraryId,
            // A library-only scope (no file open) signs without the key, never with `null`.
            ...(scope.documentId === undefined
              ? {}
              : { documentId: scope.documentId }),
          },
          expiresAt,
        }),
    )
    .digest();
}
function denied(): never {
  throw new HostAccessError(
    'Crystal local host authority could not be verified.',
    401,
  );
}
export function signLocalHostAuthorization(
  credential: string,
  binding: McpHostBinding,
  scope: LocalMcpHostScope,
  expiresAt: number,
): LocalMcpHostAuthorization {
  const parsedBinding = mcpHostBindingSchema.safeParse(binding);
  const parsedScope = localMcpHostScopeSchema.safeParse(scope);
  if (
    !credential ||
    !parsedBinding.success ||
    !parsedScope.success ||
    !validExpiry(expiresAt, Date.now())
  )
    denied();
  const claims = {
    binding: parsedBinding.data,
    scope: parsedScope.data,
    expiresAt,
  };
  return {
    kind: 'local',
    claims,
    proof: proof(credential, claims).toString('base64url'),
  };
}
export function verifyLocalHostAuthorization(
  credential: string,
  authorization: LocalMcpHostAuthorization,
  binding: McpHostBinding,
  now: number,
): LocalMcpHostAuthorization['claims'] {
  const parsed = localMcpHostAuthorizationSchema.safeParse(authorization);
  if (!credential || !parsed.success) denied();
  const claims = parsed.data.claims;
  if (
    !validExpiry(claims.expiresAt, now) ||
    claims.binding.hostId !== binding.hostId ||
    claims.binding.relayId !== binding.relayId ||
    claims.binding.relayOrigin !== binding.relayOrigin ||
    !timingSafeEqual(
      proof(credential, claims),
      Buffer.from(parsed.data.proof, 'base64url'),
    )
  )
    denied();
  return claims;
}
