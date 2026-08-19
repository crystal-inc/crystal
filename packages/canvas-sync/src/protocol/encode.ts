/**
 * Frame constructors for both directions.
 *
 * The host side is not a mirror of `parse.ts` on purpose: Crystal trusts its own
 * messages, so this file only guarantees a well-formed envelope. A CLIENT that
 * receives these must validate them itself — the loopback socket is symmetric,
 * and a client cannot know it is really talking to Crystal until it has.
 */

import {
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  type ClientMessage,
  type ClientMessageKind,
  type HostMessage,
  type HostMessageKind,
  type LocalApiEnvelope,
} from './envelope';

type BodyOf<TMessage extends { kind: string }, TKind extends TMessage['kind']> = Extract<
  TMessage,
  { kind: TKind }
> extends LocalApiEnvelope<TKind, infer TBody>
  ? TBody
  : never;

/** Build one host → client frame. */
export function hostMessage<TKind extends HostMessageKind>(
  kind: TKind,
  id: string,
  body: BodyOf<HostMessage, TKind>,
): HostMessage {
  return {
    channel: LOCAL_API_CHANNEL,
    protocolVersion: LOCAL_API_PROTOCOL_VERSION,
    id,
    kind,
    body,
  } as HostMessage;
}

/** Build one client → host frame. Used by every client of this API, including ours. */
export function clientMessage<TKind extends ClientMessageKind>(
  kind: TKind,
  id: string,
  body: BodyOf<ClientMessage, TKind>,
): ClientMessage {
  return {
    channel: LOCAL_API_CHANNEL,
    protocolVersion: LOCAL_API_PROTOCOL_VERSION,
    id,
    kind,
    body,
  } as ClientMessage;
}

/** Serialize a frame for the wire. */
export function encodeFrame(message: HostMessage | ClientMessage): string {
  return JSON.stringify(message);
}
