/**
 * The ONE door untrusted bytes come through.
 *
 * A loopback socket is reachable by any page the user happens to be visiting, so
 * every frame arriving on it is treated exactly like a hostile artifact: bounded
 * length, closed kind vocabulary, every field checked for type and size, and no
 * property read off an object before its shape is known. Nothing downstream —
 * the reconciler, the session, the document — re-checks any of this, which is
 * why it all has to happen here.
 *
 * Failure is DATA, not an exception: the caller answers a bad frame with a
 * `session.error` rather than tearing the connection down, so a client can be
 * told what it got wrong.
 */

import {
  HOST_MESSAGE_KINDS,
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  MAX_FRAME_LENGTH,
  MAX_OBSERVED_NODES,
  MAX_PAGE_OPERATIONS,
  MAX_TEXT_LENGTH,
  PAGE_OPERATION_KINDS,
  REJECTION_REASONS,
  type ClientMessage,
  type HostMessage,
  type HostMessageKind,
  type LocalApiErrorCode,
  type ObservedNode,
  type PageOperation,
  type PageStateBody,
  type RejectedNode,
} from './envelope';

export type ParsedClientFrame =
  | { readonly ok: true; readonly message: ClientMessage }
  | {
      readonly ok: false;
      readonly code: LocalApiErrorCode;
      readonly detail: string;
      /** The frame's correlation id when it was readable, so the error can be matched. */
      readonly id: string | null;
    };

function refuse(code: LocalApiErrorCode, detail: string, id: string | null = null): ParsedClientFrame {
  return { ok: false, code, detail, id };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH ? value : null;
}

/** Only finite numbers cross the boundary — `NaN` and `Infinity` are refusals. */
function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseObservedNode(value: unknown): ObservedNode | null {
  if (!isRecord(value)) return null;
  const nodeKey = text(value.nodeKey);
  const kind = text(value.kind);
  const name = typeof value.name === 'string' && value.name.length <= MAX_TEXT_LENGTH ? value.name : null;
  const x = finite(value.x);
  const y = finite(value.y);
  if (nodeKey === null || kind === null || name === null || x === null || y === null) return null;
  return { nodeKey, kind, name, x, y };
}

function parseObservedNodes(value: unknown): readonly ObservedNode[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_NODES) return null;
  const nodes: ObservedNode[] = [];
  for (const entry of value) {
    const node = parseObservedNode(entry);
    if (node === null) return null;
    nodes.push(node);
  }
  return nodes;
}

function parseRejectedNode(value: unknown): RejectedNode | null {
  if (!isRecord(value)) return null;
  const nodeKey = text(value.nodeKey);
  const name = typeof value.name === 'string' && value.name.length <= MAX_TEXT_LENGTH ? value.name : null;
  const kind = typeof value.kind === 'string' && value.kind.length <= MAX_TEXT_LENGTH ? value.kind : null;
  const reason = typeof value.reason === 'string' && value.reason in REJECTION_REASONS ? value.reason : null;
  if (nodeKey === null || name === null || kind === null || reason === null) return null;
  return { nodeKey, name, kind, reason: reason as RejectedNode['reason'] };
}

function parseRejectedNodes(value: unknown): readonly RejectedNode[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_NODES) return null;
  const rejected: RejectedNode[] = [];
  for (const entry of value) {
    const node = parseRejectedNode(entry);
    if (node === null) return null;
    rejected.push(node);
  }
  return rejected;
}

/** The part `page.state` and `page.written` share: which page, when, and what is on it. */
function parseObservedPage(body: Record<string, unknown>): PageStateBody | null {
  const pageKey = text(body.pageKey);
  const observedAt = finite(body.observedAt);
  const nodes = parseObservedNodes(body.nodes);
  if (pageKey === null || observedAt === null || nodes === null) return null;
  return { pageKey, observedAt, nodes };
}

function parsePageOperation(value: unknown): PageOperation | null {
  if (!isRecord(value)) return null;
  if (typeof value.kind !== 'string' || !(value.kind in PAGE_OPERATION_KINDS)) return null;
  const nodeKey = text(value.nodeKey);
  const x = finite(value.x);
  const y = finite(value.y);
  if (nodeKey === null || x === null || y === null) return null;
  return { kind: 'move', nodeKey, x, y };
}

/**
 * The operations a host asks a client to make.
 *
 * Exported because a CLIENT needs it: this is the one host frame whose body a
 * client acts on by writing into the user's document, and the loopback port
 * could be answered by anything on the machine. Every other host frame is read
 * for its shape alone, which is why {@link parseHostFrame} stops there.
 */
export function parsePageOperations(value: unknown): readonly PageOperation[] | null {
  if (!Array.isArray(value) || value.length > MAX_PAGE_OPERATIONS) return null;
  const operations: PageOperation[] = [];
  for (const entry of value) {
    const operation = parsePageOperation(entry);
    if (operation === null) return null;
    operations.push(operation);
  }
  return operations;
}

/**
 * Turn one raw inbound frame into a {@link ClientMessage} or a typed refusal.
 *
 * Accepts either the wire string or an already-decoded value, so a transport
 * that hands over parsed JSON does not have to re-serialize to be checked.
 */
export function parseClientFrame(raw: unknown): ParsedClientFrame {
  let decoded: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_FRAME_LENGTH) {
      return refuse('FrameTooLarge', `frame of ${raw.length} exceeds the ${MAX_FRAME_LENGTH} limit`);
    }
    try {
      decoded = JSON.parse(raw);
    } catch {
      return refuse('MalformedFrame', 'frame is not valid JSON');
    }
  }

  if (!isRecord(decoded)) return refuse('MalformedFrame', 'frame is not an object');
  if (decoded.channel !== LOCAL_API_CHANNEL) return refuse('MalformedFrame', 'frame is not addressed to this API');

  const id = text(decoded.id);
  if (id === null) return refuse('MalformedFrame', 'frame has no usable correlation id');

  const protocolVersion = finite(decoded.protocolVersion);
  if (protocolVersion === null) return refuse('MalformedFrame', 'frame has no protocol version', id);
  if (protocolVersion !== LOCAL_API_PROTOCOL_VERSION) {
    return refuse(
      'UnsupportedProtocolVersion',
      `this build speaks protocol ${LOCAL_API_PROTOCOL_VERSION}, the frame declared ${protocolVersion}`,
      id,
    );
  }

  const kind = decoded.kind;
  const body = decoded.body;
  if (typeof kind !== 'string') return refuse('MalformedFrame', 'frame has no kind', id);
  if (!isRecord(body)) return refuse('MalformedFrame', 'frame has no body object', id);

  const envelope = { channel: LOCAL_API_CHANNEL, protocolVersion: LOCAL_API_PROTOCOL_VERSION, id } as const;

  switch (kind) {
    case 'session.hello': {
      const client = body.client;
      if (!isRecord(client)) return refuse('MalformedFrame', 'session.hello has no client', id);
      const name = text(client.name);
      const version = text(client.version);
      if (name === null || version === null) {
        return refuse('MalformedFrame', 'session.hello needs a client name and version', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { client: { name, version } } } };
    }
    case 'page.pair': {
      const pageKey = text(body.pageKey);
      const pageName = typeof body.pageName === 'string' && body.pageName.length <= MAX_TEXT_LENGTH
        ? body.pageName
        : null;
      const nodes = parseObservedNodes(body.nodes);
      if (pageKey === null || pageName === null || nodes === null) {
        return refuse('MalformedFrame', 'page.pair needs a page key, a page name and a node list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { pageKey, pageName, nodes } } };
    }
    case 'page.state': {
      const state = parseObservedPage(body);
      if (state === null) {
        return refuse('MalformedFrame', 'page.state needs a page key, an observation time and a node list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: state } };
    }
    case 'page.written': {
      // A write report IS a page state, plus what the client managed to do with
      // what it was asked. Parsing the shared part once is what keeps the two
      // bodies from drifting into two different ideas of a reported page.
      const state = parseObservedPage(body);
      const applied = finite(body.applied);
      const rejected = parseRejectedNodes(body.rejected);
      if (state === null || applied === null || rejected === null) {
        return refuse('MalformedFrame', 'page.written needs a page state, a count and a rejected list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { ...state, applied, rejected } } };
    }
    default:
      return refuse('UnknownMessageKind', `"${kind}" is not in this API's vocabulary`, id);
  }
}

/**
 * The same door, from the client's side.
 *
 * A loopback socket is symmetric: a client cannot know it really reached Crystal
 * until it has checked what came back, and the port could be answered by
 * anything on the machine. So a client validates too — shape and kind, plus the
 * one body a client ACTS on rather than displays.
 *
 * `page.write` is that one. Everything else a host says ends up in a status
 * line; `page.write` ends up in the user's document, so its operations are
 * checked to the same standard as an inbound frame on the host side. A frame
 * whose operations do not check out is refused whole rather than partly applied.
 */
export function parseHostFrame(raw: unknown): HostMessage | null {
  let decoded: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_FRAME_LENGTH) return null;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!isRecord(decoded)) return null;
  if (decoded.channel !== LOCAL_API_CHANNEL) return null;
  if (decoded.protocolVersion !== LOCAL_API_PROTOCOL_VERSION) return null;
  const id = text(decoded.id);
  if (id === null) return null;
  if (typeof decoded.kind !== 'string' || !(decoded.kind in HOST_MESSAGE_KINDS)) return null;
  const body = decoded.body;
  if (!isRecord(body)) return null;

  if (decoded.kind === 'page.write') {
    const pageKey = text(body.pageKey);
    const operations = parsePageOperations(body.operations);
    if (pageKey === null || operations === null) return null;
    return {
      channel: LOCAL_API_CHANNEL,
      protocolVersion: LOCAL_API_PROTOCOL_VERSION,
      id,
      kind: 'page.write',
      body: { pageKey, operations },
    };
  }

  return decoded as unknown as HostMessage;
}

/** Narrow a validated host frame to one kind. */
export function isHostMessage<TKind extends HostMessageKind>(
  message: HostMessage,
  kind: TKind,
): message is Extract<HostMessage, { kind: TKind }> {
  return message.kind === kind;
}
