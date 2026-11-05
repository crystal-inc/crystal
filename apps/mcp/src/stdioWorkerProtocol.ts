import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import { isJsonObject } from '@repo/api-contracts/mcp-host/relay';

// The stable stdio bridge and its replaceable worker must agree on this
// private handshake even when their packages are from different releases.
export const STDIO_WORKER_PROTOCOL = 1;

export interface UpstreamSession {
  origin: string;
  id: string;
  protocolVersion: string;
  instructions: string;
}

export function parseUpstreamSession(value: unknown): UpstreamSession {
  if (
    !isJsonObject(value) ||
    typeof value.origin !== 'string' ||
    typeof value.id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(value.id) ||
    typeof value.protocolVersion !== 'string' ||
    !SUPPORTED_PROTOCOL_VERSIONS.includes(value.protocolVersion) ||
    typeof value.instructions !== 'string'
  )
    throw new Error('MCP_WORKER_SESSION_INVALID');
  const url = new URL(value.origin);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.origin !== value.origin
  )
    throw new Error('MCP_WORKER_SESSION_INVALID');
  return {
    origin: value.origin,
    id: value.id,
    protocolVersion: value.protocolVersion,
    instructions: value.instructions,
  };
}
