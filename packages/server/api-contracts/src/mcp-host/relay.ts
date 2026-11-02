import type { CanonicalJsonValue } from '@repo/shared';
export type JsonValue = CanonicalJsonValue;
export type JsonObject = { [key: string]: CanonicalJsonValue };
export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | {
      type: 'resource_link';
      uri: string;
      name: string;
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
    };
export interface McpToolResult {
  content: McpContent[];
  structuredContent?: JsonObject;
  isError?: boolean;
}
export interface McpCallContext {
  connectionId: string;
  signal: AbortSignal;
}
export interface McpExecutionPort {
  execute(
    name: string,
    input: JsonObject,
    context: McpCallContext,
  ): Promise<McpToolResult>;
  releaseConnection?(connectionId: string): void | Promise<void>;
}
export class McpToolError extends Error {}
export function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function toolError(message: string): McpToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
export const MCP_HOST_MAX_BODY_BYTES = 16 * 1024 * 1024;
export const MCP_LOCAL_PORT = 23589;
export const MCP_LOCAL_ORIGIN = `http://127.0.0.1:${MCP_LOCAL_PORT}`;

export type HostCommand =
  | {
      kind: 'call';
      callId: string;
      name: string;
      input: JsonObject;
      connectionId: string;
      deadline: number;
    }
  | { kind: 'cancel'; callId: string }
  | { kind: 'release-connection'; connectionId: string };

export function parseHostCommand(value: unknown): HostCommand {
  if (!isJsonObject(value)) throw new Error('Invalid host command');
  if (value.kind === 'release-connection') {
    if (
      Object.keys(value).some(
        (key) => !['kind', 'connectionId'].includes(key),
      ) ||
      typeof value.connectionId !== 'string' ||
      !value.connectionId
    )
      throw new Error('Invalid host connection cleanup');
    return { kind: 'release-connection', connectionId: value.connectionId };
  }
  if (typeof value.callId !== 'string' || !value.callId)
    throw new Error('Invalid host command');
  if (value.kind === 'cancel') return { kind: 'cancel', callId: value.callId };
  const name =
    typeof value.name === 'string' && value.name.length <= 100
      ? value.name
      : undefined;
  if (
    value.kind !== 'call' ||
    !name ||
    !isJsonObject(value.input) ||
    typeof value.connectionId !== 'string' ||
    !value.connectionId ||
    typeof value.deadline !== 'number' ||
    !Number.isFinite(value.deadline)
  )
    throw new Error('Invalid host invocation');
  return {
    kind: 'call',
    callId: value.callId,
    name,
    input: value.input,
    connectionId: value.connectionId,
    deadline: value.deadline,
  };
}

export function parseHostResult(value: unknown): McpToolResult {
  if (
    !isJsonObject(value) ||
    !Array.isArray(value.content) ||
    (value.isError !== undefined && typeof value.isError !== 'boolean') ||
    (value.structuredContent !== undefined &&
      !isJsonObject(value.structuredContent))
  )
    throw new Error('Invalid host result');
  const content: McpContent[] = value.content.map((item) => {
    if (!isJsonObject(item)) throw new Error('Invalid host content');
    if (item.type === 'text' && typeof item.text === 'string')
      return { type: 'text', text: item.text };
    if (
      item.type === 'image' &&
      (item.mimeType === 'image/png' ||
        item.mimeType === 'image/jpeg' ||
        item.mimeType === 'image/webp') &&
      typeof item.data === 'string' &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        item.data,
      )
    )
      return { type: 'image', mimeType: item.mimeType, data: item.data };
    if (
      item.type === 'resource_link' &&
      Object.keys(item).every((key) =>
        ['type', 'uri', 'name', 'mimeType'].includes(key),
      ) &&
      typeof item.uri === 'string' &&
      /^crystal-image:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{64}\.(png|jpg|webp)$/.test(
        item.uri,
      ) &&
      typeof item.name === 'string' &&
      item.uri.endsWith('/' + item.name) &&
      ((item.mimeType === 'image/png' && item.name.endsWith('.png')) ||
        (item.mimeType === 'image/jpeg' && item.name.endsWith('.jpg')) ||
        (item.mimeType === 'image/webp' && item.name.endsWith('.webp')))
    )
      return {
        type: 'resource_link',
        uri: item.uri,
        name: item.name,
        mimeType: item.mimeType,
      };
    throw new Error('Invalid host content');
  });
  return {
    content,
    ...(value.isError !== undefined ? { isError: value.isError } : {}),
    ...(value.structuredContent !== undefined
      ? { structuredContent: value.structuredContent }
      : {}),
  };
}
