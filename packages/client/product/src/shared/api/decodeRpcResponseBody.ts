import {
  StandardRPCJsonSerializer,
  StandardRPCSerializer,
} from '@orpc/client/standard';

const serializer = new StandardRPCSerializer(new StandardRPCJsonSerializer());

/**
 * Decode a successful RPC answer taken raw (`callForRawResponseBody`) exactly
 * as the link would have: the JSON envelope and its special types (dates,
 * maps, sets, …). Runs anywhere, a worker included. The links use the default
 * serializer; a link with custom serializers would need them here too.
 */
export function decodeRpcResponseBody(bytes: ArrayBuffer): unknown {
  const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
  return serializer.deserialize(body as never);
}
