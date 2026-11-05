import { randomUUID } from 'node:crypto';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
} from '@modelcontextprotocol/sdk/types.js';

/** A resumed SDK client starts its request counter from zero. Namespace its
 * IDs so they cannot collide with IDs already used in the upstream session. */
export function resumedHttpTransport(
  http: StreamableHTTPClientTransport,
): Transport {
  const prefix = randomUUID() + ':';
  const resumed: Transport = {
    get sessionId() {
      return http.sessionId;
    },
    async start() {
      http.onclose = () => resumed.onclose?.();
      http.onerror = (error) => resumed.onerror?.(error);
      http.onmessage = (message) => {
        if (
          isJSONRPCResultResponse(message) ||
          isJSONRPCErrorResponse(message)
        ) {
          if (typeof message.id === 'string' && message.id.startsWith(prefix)) {
            resumed.onmessage?.({
              ...message,
              id: Number(message.id.slice(prefix.length)),
            });
          }
        } else {
          resumed.onmessage?.(message);
        }
      };
      await http.start();
    },
    close: () => http.close(),
    send(message, options) {
      if (isJSONRPCRequest(message)) {
        return http.send({ ...message, id: prefix + message.id }, options);
      }
      if (
        'method' in message &&
        message.method === 'notifications/cancelled' &&
        typeof message.params?.requestId === 'number'
      ) {
        return http.send(
          {
            ...message,
            params: {
              ...message.params,
              requestId: prefix + message.params.requestId,
            },
          },
          options,
        );
      }
      return http.send(message, options);
    },
  };
  return resumed;
}
