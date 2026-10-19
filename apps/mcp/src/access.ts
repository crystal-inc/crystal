import { McpToolError } from '@repo/api-contracts/mcp-host/relay';
import {
  verifiedMcpHostSchema,
  type McpHostBinding,
  type VerifiedMcpHost,
} from '@repo/api-contracts/mcp-host/authority';

export class HostAccessError extends McpToolError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export function createHostAuthority(apiOrigin: () => string | undefined) {
  return async (
    token: string,
    binding: McpHostBinding,
    signal?: AbortSignal,
  ): Promise<VerifiedMcpHost> => {
    const origin = apiOrigin();
    if (!origin)
      throw new HostAccessError(
        'Crystal backend authority is not configured.',
        503,
      );
    const endpoint = new URL('/mcp/host-grants/verify', origin);
    if (
      endpoint.protocol !== 'https:' &&
      !(
        endpoint.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      )
    )
      throw new HostAccessError(
        'Crystal backend authority requires HTTPS or loopback HTTP.',
        503,
      );
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
          : AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(binding),
      });
    } catch {
      throw new HostAccessError(
        'Crystal backend authority is unavailable.',
        503,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HostAccessError(
        response.status === 401
          ? 'Crystal host authorization ended.'
          : 'Crystal backend authority is unavailable.',
        response.status === 401 ? 401 : 503,
      );
    }
    const parsed = verifiedMcpHostSchema.safeParse(await response.json());
    if (
      !parsed.success ||
      parsed.data.expiresAt <= Date.now() ||
      parsed.data.binding.hostId !== binding.hostId ||
      parsed.data.binding.relayId !== binding.relayId ||
      parsed.data.binding.relayOrigin !== binding.relayOrigin
    )
      throw new HostAccessError(
        'Crystal host authority could not be verified.',
        401,
      );
    return parsed.data;
  };
}
