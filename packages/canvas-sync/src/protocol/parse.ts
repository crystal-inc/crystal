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

import { SYNC_PROPERTY_TYPES, type SyncProperty, type SyncPropertyBag, type SyncPropertyValue } from '../properties';
import {
  HOST_MESSAGE_KINDS,
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  MAX_CONTENT_LENGTH,
  MAX_FRAME_LENGTH,
  MAX_OBSERVED_NODES,
  MAX_PAGE_OPERATIONS,
  MAX_PROPERTY_DEPTH,
  MAX_PROPERTY_MEMBERS,
  MAX_TEXT_LENGTH,
  MAX_UNREADABLE_VALUES,
  PAGE_ADOPTIONS,
  PAGE_OPERATION_KINDS,
  REJECTION_REASONS,
  type ClientMessage,
  type CreatedNode,
  type DroppedElement,
  type HostMessage,
  type HostMessageKind,
  type LocalApiErrorCode,
  type ObservedNode,
  type PageAdoption,
  type PageOperation,
  type PageStateBody,
  type RejectedNode,
  type UnreadableValue,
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

/** A name may be empty; an identifier may not. Both are bounded. */
function label(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_TEXT_LENGTH ? value : null;
}

/** Only finite numbers cross the boundary — `NaN` and `Infinity` are refusals. */
function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A whole, non-negative position. A fractional or negative index is a refusal. */
function ordinal(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** A node key, or `null` for the page root. Absent is NOT the same as `null`. */
function optionalKey(value: unknown): { readonly key: string | null } | null {
  if (value === null) return { key: null };
  const key = text(value);
  return key === null ? null : { key };
}

/**
 * One carried property's value: JSON, bounded in depth and in total members.
 *
 * A paint set is a small tree of numbers and words, and a client that sends a
 * megabyte of nesting under `fills` is not a client having a bad day — so the
 * bound is a refusal, never a truncation. Strings are bounded at CONTENT length
 * because `characters` legitimately holds a paragraph.
 */
function propertyValue(
  value: unknown,
  budget: { members: number },
  depth = 0,
): { readonly value: SyncPropertyValue } | null {
  // Wrapped rather than returned bare: a JSON `null` inside a paint is a real
  // value, and a bare `null` is this function's refusal, so the two have to stay
  // distinguishable on the way back up.
  if (depth > MAX_PROPERTY_DEPTH) return null;
  if (--budget.members < 0) return null;

  if (value === null) return { value: null };
  if (typeof value === 'boolean') return { value };
  if (typeof value === 'number') return Number.isFinite(value) ? { value } : null;
  if (typeof value === 'string') return value.length <= MAX_CONTENT_LENGTH ? { value } : null;

  if (Array.isArray(value)) {
    const members: SyncPropertyValue[] = [];
    for (const entry of value) {
      const member = propertyValue(entry, budget, depth + 1);
      if (member === null) return null;
      members.push(member.value);
    }
    return { value: members };
  }

  if (isRecord(value)) {
    const members: Record<string, SyncPropertyValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key.length > MAX_TEXT_LENGTH) return null;
      const member = propertyValue(entry, budget, depth + 1);
      if (member === null) return null;
      members[key] = member.value;
    }
    return { value: members };
  }

  return null;
}

const SYNC_PROPERTY_NAMES = new Set<string>(Object.keys(SYNC_PROPERTY_TYPES));

/**
 * A bag of carried properties.
 *
 * A key outside the table is a refusal rather than something to ignore: this API
 * has a closed vocabulary, and quietly dropping an unknown property would let a
 * client believe it had sent something it had not.
 */
function parsePropertyBag(value: unknown): SyncPropertyBag | null {
  if (!isRecord(value)) return null;
  const budget = { members: MAX_PROPERTY_MEMBERS };
  const bag: { [K in SyncProperty]?: SyncPropertyValue } = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!SYNC_PROPERTY_NAMES.has(key)) return null;
    if (entry === undefined) continue;
    const parsed = propertyValue(entry, budget);
    if (parsed === null) return null;
    bag[key as SyncProperty] = parsed.value;
  }
  return bag;
}

function parseObservedNode(value: unknown): ObservedNode | null {
  if (!isRecord(value)) return null;
  const nodeKey = text(value.nodeKey);
  const kind = text(value.kind);
  const parentKey = optionalKey(value.parentKey);
  const index = ordinal(value.index);
  const properties = parsePropertyBag(value.properties);
  if (nodeKey === null || kind === null || parentKey === null || index === null || properties === null) return null;
  // ABSENT and `null` are different facts here: absent means "not an instance",
  // `null` means "an instance of nothing". Only the second describes a node the
  // reconciler has to cut, so the two must survive parsing separately.
  if (value.componentKey === undefined) return { nodeKey, kind, parentKey: parentKey.key, index, properties };
  const componentKey = optionalKey(value.componentKey);
  if (componentKey === null) return null;
  return { nodeKey, kind, parentKey: parentKey.key, index, properties, componentKey: componentKey.key };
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
  const name = label(value.name);
  const kind = label(value.kind);
  const detail = label(value.detail);
  const reason = typeof value.reason === 'string' && value.reason in REJECTION_REASONS ? value.reason : null;
  if (nodeKey === null || name === null || kind === null || reason === null || detail === null) return null;
  return { nodeKey, name, kind, reason: reason as RejectedNode['reason'], detail };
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

function parseCreatedNodes(value: unknown): readonly CreatedNode[] | null {
  if (!Array.isArray(value) || value.length > MAX_PAGE_OPERATIONS) return null;
  const created: CreatedNode[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const ref = text(entry.ref);
    const nodeKey = text(entry.nodeKey);
    if (ref === null || nodeKey === null) return null;
    created.push({ ref, nodeKey });
  }
  return created;
}

/**
 * The four fields every report of a loss names: WHICH element, and WHY.
 *
 * Said once because all three loss shapes carry it — a dropped element, a
 * rejected node, an unreadable value — and a fourth would carry it too. What
 * differs between them is the one field saying what KIND of loss it is, so that
 * is all each caller checks for itself.
 */
function parseLostElement(
  value: unknown,
): { readonly nodeKey: string; readonly kind: string; readonly name: string; readonly detail: string } | null {
  if (!isRecord(value)) return null;
  const nodeKey = text(value.nodeKey);
  const kind = label(value.kind);
  const name = label(value.name);
  const detail = label(value.detail);
  if (nodeKey === null || kind === null || name === null || detail === null) return null;
  return { nodeKey, kind, name, detail };
}

function parseDroppedElements(value: unknown): readonly DroppedElement[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_NODES) return null;
  const dropped: DroppedElement[] = [];
  for (const entry of value) {
    const element = parseLostElement(entry);
    const reason =
      isRecord(entry) && typeof entry.reason === 'string' && entry.reason in REJECTION_REASONS ? entry.reason : null;
    if (element === null || reason === null) return null;
    dropped.push({ ...element, reason: reason as DroppedElement['reason'] });
  }
  return dropped;
}

/**
 * Values of carried elements the client could not read.
 *
 * ABSENT is accepted and means "none", which is the one place this parser is not
 * strict about a missing field — and it is a statement about the sender rather
 * than a relaxation: a client built before the field existed dropped those
 * elements whole and reported them in `dropped`, so it genuinely had none of
 * these. Present-but-malformed is refused like everything else.
 *
 * Bounded by its OWN limit and not by the node count: one element can refuse
 * several of its values, so a page well inside the node bound can name more
 * losses than there are nodes, and refusing the frame for that would fail the
 * pairing over a page nobody would call large.
 */
function parseUnreadableValues(value: unknown): readonly UnreadableValue[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_UNREADABLE_VALUES) return null;
  const unreadable: UnreadableValue[] = [];
  for (const entry of value) {
    const element = parseLostElement(entry);
    const property = isRecord(entry) ? text(entry.property) : null;
    if (element === null || property === null) return null;
    unreadable.push({ ...element, property });
  }
  return unreadable;
}

/** The part `page.state` and `page.written` share: which page, when, and what is on it. */
function parseObservedPage(body: Record<string, unknown>): PageStateBody | null {
  const pageKey = text(body.pageKey);
  const observedAt = finite(body.observedAt);
  const nodes = parseObservedNodes(body.nodes);
  const dropped = parseDroppedElements(body.dropped);
  const unreadable = parseUnreadableValues(body.unreadable);
  if (pageKey === null || observedAt === null || nodes === null || dropped === null || unreadable === null) {
    return null;
  }
  return { pageKey, observedAt, nodes, dropped, unreadable };
}

function parsePageOperation(value: unknown): PageOperation | null {
  if (!isRecord(value)) return null;
  if (typeof value.kind !== 'string' || !(value.kind in PAGE_OPERATION_KINDS)) return null;

  switch (value.kind as PageOperation['kind']) {
    case 'create': {
      const ref = text(value.ref);
      const nodeKind = text(value.nodeKind);
      const parentKey = optionalKey(value.parentKey);
      const after = optionalKey(value.after);
      const componentKey = optionalKey(value.componentKey);
      const properties = parsePropertyBag(value.properties);
      if (ref === null || nodeKind === null || parentKey === null || after === null || properties === null) return null;
      if (componentKey === null) return null;
      return {
        kind: 'create',
        ref,
        nodeKind,
        parentKey: parentKey.key,
        after: after.key,
        componentKey: componentKey.key,
        properties,
      };
    }
    case 'delete': {
      const nodeKey = text(value.nodeKey);
      return nodeKey === null ? null : { kind: 'delete', nodeKey };
    }
    case 'place': {
      const nodeKey = text(value.nodeKey);
      const parentKey = optionalKey(value.parentKey);
      const after = optionalKey(value.after);
      if (nodeKey === null || parentKey === null || after === null) return null;
      return { kind: 'place', nodeKey, parentKey: parentKey.key, after: after.key };
    }
    case 'update': {
      const nodeKey = text(value.nodeKey);
      const properties = parsePropertyBag(value.properties);
      if (nodeKey === null || properties === null) return null;
      return { kind: 'update', nodeKey, properties };
    }
  }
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
      const capabilityHost = text(client.capabilityHost);
      if (name === null || version === null || capabilityHost === null) {
        return refuse('MalformedFrame', 'session.hello needs a client name, version and capability host', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { client: { name, version, capabilityHost } } } };
    }
    case 'page.pair': {
      const pageKey = text(body.pageKey);
      const pageName = label(body.pageName);
      const adopt = typeof body.adopt === 'string' && body.adopt in PAGE_ADOPTIONS ? (body.adopt as PageAdoption) : null;
      const nodes = parseObservedNodes(body.nodes);
      const dropped = parseDroppedElements(body.dropped);
      const unreadable = parseUnreadableValues(body.unreadable);
      if (
        pageKey === null ||
        pageName === null ||
        adopt === null ||
        nodes === null ||
        dropped === null ||
        unreadable === null
      ) {
        return refuse('MalformedFrame', 'page.pair needs a page key, a page name, an adoption side and a node list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { pageKey, pageName, adopt, nodes, dropped, unreadable } } };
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
      const created = parseCreatedNodes(body.created);
      const rejected = parseRejectedNodes(body.rejected);
      if (state === null || applied === null || created === null || rejected === null) {
        return refuse('MalformedFrame', 'page.written needs a page state, a count, a created list and a rejected list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { ...state, applied, created, rejected } } };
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
