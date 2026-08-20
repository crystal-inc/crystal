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
  DEFAULT_WRITE_PHASE,
  FILE_PAGE_OPERATION_KINDS,
  HOST_MESSAGE_KINDS,
  LOCAL_API_CHANNEL,
  LOCAL_API_PROTOCOL_VERSION,
  MAX_CONTENT_LENGTH,
  MAX_FRAME_LENGTH,
  MAX_OBSERVED_NODES,
  MAX_OBSERVED_PAGES,
  MAX_PAGE_OPERATIONS,
  MAX_PROPERTY_DEPTH,
  MAX_PROPERTY_MEMBERS,
  MAX_TEXT_LENGTH,
  MAX_UNREADABLE_VALUES,
  PAGE_ADOPTIONS,
  PAGE_OPERATION_KINDS,
  PAGE_REJECTION_REASONS,
  REJECTION_REASONS,
  SYNC_WRITE_PHASES,
  type ClientMessage,
  type CreatedNode,
  type CreatedPage,
  type DroppedElement,
  type FilePageOperation,
  type FileStateBody,
  type HostMessage,
  type HostMessageKind,
  type LocalApiErrorCode,
  type ObservedNode,
  type ObservedPage,
  type PageAdoption,
  type PageOperation,
  type RejectedNode,
  type RejectedPage,
  type SyncWritePhase,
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

/**
 * Is this string one of a closed vocabulary's OWN members?
 *
 * Every one of this file's closed sets — message kinds, operation kinds,
 * rejection reasons, write phases, adoption modes — used to be checked with
 * `in`, which walks the prototype chain: `'constructor'`, `'toString'`,
 * `'valueOf'` and `'__proto__'` all answer `true` for any object literal. On a
 * loopback socket anything on the machine can answer, that is a value from a
 * hostile page passing a vocabulary check.
 *
 * The consequences differ per site and none of them is comfortable. A frame kind
 * of `constructor` reaches a `switch` that matches no case; an adoption mode of
 * `toString` reaches the reconciler, which decides whether a document's content
 * is DELETED. This is the third appearance of the same defect in this package —
 * `parseFileLink`'s table and the capability boundary's host row were the first
 * two — so it is answered once, here, rather than a fourth time later.
 *
 * `Object.hasOwn` is the whole fix, and the type predicate is what makes the
 * call sites stop asserting.
 */
function memberOf<TTable extends Record<string, true>>(
  value: unknown,
  table: TTable,
): value is Extract<keyof TTable, string> {
  return typeof value === 'string' && Object.hasOwn(table, value);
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
    const members: [string, SyncPropertyValue][] = [];
    for (const [key, entry] of Object.entries(value)) {
      if (key.length > MAX_TEXT_LENGTH) return null;
      const member = propertyValue(entry, budget, depth + 1);
      if (member === null) return null;
      members.push([key, member.value]);
    }
    // Built in one call rather than accumulated into `{}` with `members[key] =`,
    // and the difference is the whole reason this function is careful. A carried
    // value's KEYS are as untrusted as its values, `__proto__` is an ordinary key
    // in JSON, and `JSON.parse` hands it over as a real own property — so
    // `Object.entries` yields it and the assignment would invoke
    // `Object.prototype`'s setter, moving it out of the accumulator's own keys
    // and into its PROTOTYPE. The value then reads as a paint set that is missing
    // a member and answers for one it never received, which `sameExactly` in
    // `../properties/tolerance.ts` used to read straight through. `fromEntries`
    // defines each member instead of assigning it, so `__proto__` stays a member.
    return { value: Object.fromEntries(members) };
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
  const pageKey = text(value.pageKey);
  const kind = text(value.kind);
  const parentKey = optionalKey(value.parentKey);
  const index = ordinal(value.index);
  const properties = parsePropertyBag(value.properties);
  if (nodeKey === null || pageKey === null || kind === null) return null;
  if (parentKey === null || index === null || properties === null) return null;
  const node = { nodeKey, pageKey, kind, parentKey: parentKey.key, index, properties };
  // ABSENT and `null` are different facts here: absent means "not an instance",
  // `null` means "an instance of nothing". Only the second describes a node the
  // reconciler has to cut, so the two must survive parsing separately.
  if (value.componentKey === undefined) return node;
  const componentKey = optionalKey(value.componentKey);
  if (componentKey === null) return null;
  return { ...node, componentKey: componentKey.key };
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

/**
 * The file's pages.
 *
 * Bounded by its own ceiling rather than by the node one: a page costs a name
 * and an ordinal, and the two are limited by different things.
 */
function parseObservedPages(value: unknown): readonly ObservedPage[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_PAGES) return null;
  const pages: ObservedPage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const pageKey = text(entry.pageKey);
    // A page's name may be empty, like any other name; its KEY may not.
    const name = label(entry.name);
    const index = ordinal(entry.index);
    if (pageKey === null || name === null || index === null) return null;
    pages.push({ pageKey, name, index });
  }
  return pages;
}

function parseRejectedNode(value: unknown): RejectedNode | null {
  if (!isRecord(value)) return null;
  const nodeKey = text(value.nodeKey);
  const name = label(value.name);
  const kind = label(value.kind);
  const detail = label(value.detail);
  const reason = memberOf(value.reason, REJECTION_REASONS) ? value.reason : null;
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

function parseCreatedPages(value: unknown): readonly CreatedPage[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_PAGES) return null;
  const created: CreatedPage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const ref = text(entry.ref);
    const pageKey = text(entry.pageKey);
    if (ref === null || pageKey === null) return null;
    created.push({ ref, pageKey });
  }
  return created;
}

function parseRejectedPages(value: unknown): readonly RejectedPage[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_PAGES) return null;
  const rejected: RejectedPage[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const pageKey = text(entry.pageKey);
    const name = label(entry.name);
    const detail = label(entry.detail);
    const reason =
      memberOf(entry.reason, PAGE_REJECTION_REASONS) ? entry.reason : null;
    if (pageKey === null || name === null || detail === null || reason === null) return null;
    rejected.push({ pageKey, name, detail, reason: reason as RejectedPage['reason'] });
  }
  return rejected;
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
      isRecord(entry) && memberOf(entry.reason, REJECTION_REASONS) ? entry.reason : null;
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

/**
 * A link back to the client's file, as the client sent it.
 *
 * ABSENT is accepted and means "this client cannot name one", which is a true
 * statement about several hosts rather than a relaxation — Figma hands a plugin
 * its file key only under `enablePrivatePluginApi`. Present-but-malformed is
 * refused like everything else.
 *
 * Bounded at CONTENT length rather than at identifier length, and the reason is
 * about the FRAME rather than about the link: a file URL carries the document's
 * title, a designer may have typed a paragraph into that title, and refusing the
 * frame would fail the whole pairing over a long name. So the ceiling here is
 * only high enough that no ordinary file trips it.
 *
 * It is not the ceiling that decides what is KEPT. `parseFileLink` in
 * `@repo/canvas-sync/record` caps the tail at 120 characters and drops anything
 * outside a slug's alphabet, so the value that reaches a document is around two
 * hundred characters whatever arrives here — comfortably inside the record's own
 * `MAX_RECORD_TEXT_LENGTH`. Three numbers, one decision, and this is the only
 * one that could refuse a frame.
 */
function parseFileUrl(value: unknown): { readonly fileUrl?: string } | null {
  if (value === undefined) return {};
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CONTENT_LENGTH
    ? { fileUrl: value }
    : null;
}

/**
 * Whether the hand that produced a frame has stopped.
 *
 * Absent is a VALUE rather than a gap — `'settle'`, the state a side reports
 * when nothing is currently moving away from it — so a client that never speaks
 * of gestures parses cleanly. Present-but-not-a-phase is refused like every
 * other malformed field: a caller that meant to say something and said it wrong
 * must not be read as one that said nothing.
 */
function parseWritePhase(value: unknown): SyncWritePhase | null {
  if (value === undefined) return DEFAULT_WRITE_PHASE;
  return memberOf(value, SYNC_WRITE_PHASES) ? value : null;
}

/**
 * Which write a report is the answer to, when the client says.
 *
 * Absent is a legitimate answer — a client built before the field reports none —
 * so it parses to a body with no `writeId` rather than to a refusal. Present but
 * malformed is refused like every other field: a client that meant to correlate
 * and got it wrong must not be read as one that never tried, because the host's
 * fallback for silence is a guess and a guess made on a broken value is worse
 * than one made on none.
 */
function parseWriteId(value: unknown): { readonly writeId?: string } | null {
  if (value === undefined) return {};
  const id = text(value);
  return id === null ? null : { writeId: id };
}

/** The part `file.state` and `file.written` share: which file, when, and what is in it. */
function parseObservedFile(body: Record<string, unknown>): Omit<FileStateBody, 'phase'> | null {
  const fileKey = text(body.fileKey);
  const observedAt = finite(body.observedAt);
  const pages = parseObservedPages(body.pages);
  const nodes = parseObservedNodes(body.nodes);
  const dropped = parseDroppedElements(body.dropped);
  const unreadable = parseUnreadableValues(body.unreadable);
  if (fileKey === null || observedAt === null || pages === null) return null;
  if (nodes === null || dropped === null || unreadable === null) return null;
  return { fileKey, observedAt, pages, nodes, dropped, unreadable };
}

function parsePageOperation(value: unknown): PageOperation | null {
  if (!isRecord(value)) return null;
  if (!memberOf(value.kind, PAGE_OPERATION_KINDS)) return null;

  switch (value.kind as PageOperation['kind']) {
    case 'create': {
      const ref = text(value.ref);
      const nodeKind = text(value.nodeKind);
      const pageKey = text(value.pageKey);
      const parentKey = optionalKey(value.parentKey);
      const after = optionalKey(value.after);
      const componentKey = optionalKey(value.componentKey);
      const properties = parsePropertyBag(value.properties);
      if (ref === null || nodeKind === null || pageKey === null || parentKey === null) return null;
      if (after === null || properties === null || componentKey === null) return null;
      return {
        kind: 'create',
        ref,
        nodeKind,
        pageKey,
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
      const pageKey = text(value.pageKey);
      const parentKey = optionalKey(value.parentKey);
      const after = optionalKey(value.after);
      if (nodeKey === null || pageKey === null || parentKey === null || after === null) return null;
      return { kind: 'place', nodeKey, pageKey, parentKey: parentKey.key, after: after.key };
    }
    case 'update': {
      const nodeKey = text(value.nodeKey);
      const properties = parsePropertyBag(value.properties);
      if (nodeKey === null || properties === null) return null;
      return { kind: 'update', nodeKey, properties };
    }
  }
}

function parseFilePageOperation(value: unknown): FilePageOperation | null {
  if (!isRecord(value)) return null;
  if (!memberOf(value.kind, FILE_PAGE_OPERATION_KINDS)) return null;

  switch (value.kind as FilePageOperation['kind']) {
    case 'create-page': {
      const ref = text(value.ref);
      const name = label(value.name);
      const after = optionalKey(value.after);
      if (ref === null || name === null || after === null) return null;
      return { kind: 'create-page', ref, name, after: after.key };
    }
    case 'delete-page': {
      const pageKey = text(value.pageKey);
      return pageKey === null ? null : { kind: 'delete-page', pageKey };
    }
    case 'rename-page': {
      const pageKey = text(value.pageKey);
      const name = label(value.name);
      if (pageKey === null || name === null) return null;
      return { kind: 'rename-page', pageKey, name };
    }
    case 'move-page': {
      const pageKey = text(value.pageKey);
      const after = optionalKey(value.after);
      if (pageKey === null || after === null) return null;
      return { kind: 'move-page', pageKey, after: after.key };
    }
  }
}

/**
 * The page changes a host asks a client to make.
 *
 * Exported for the same reason {@link parsePageOperations} is: this is part of
 * the one host frame a client acts on by writing into the user's document, and
 * the loopback port could be answered by anything on the machine. Bounded by the
 * page ceiling, because a frame that renamed ten thousand pages is not a frame.
 */
export function parseFilePageOperations(value: unknown): readonly FilePageOperation[] | null {
  if (!Array.isArray(value) || value.length > MAX_OBSERVED_PAGES) return null;
  const operations: FilePageOperation[] = [];
  for (const entry of value) {
    const operation = parseFilePageOperation(entry);
    if (operation === null) return null;
    operations.push(operation);
  }
  return operations;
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
    case 'session.status': {
      const fileKey = text(body.fileKey);
      const fileUrl = parseFileUrl(body.fileUrl);
      if (fileKey === null || fileUrl === null) {
        return refuse('MalformedFrame', 'session.status needs a file key, and a readable link when it sends one', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { fileKey, ...fileUrl } } };
    }
    case 'session.reconnect': {
      const fileKey = text(body.fileKey);
      const fileUrl = parseFileUrl(body.fileUrl);
      const pages = parseObservedPages(body.pages);
      const nodes = parseObservedNodes(body.nodes);
      const dropped = parseDroppedElements(body.dropped);
      const unreadable = parseUnreadableValues(body.unreadable);
      if (fileKey === null || fileUrl === null) {
        return refuse('MalformedFrame', 'session.reconnect needs a file key, and a readable link when it sends one', id);
      }
      if (pages === null || nodes === null || dropped === null || unreadable === null) {
        return refuse('MalformedFrame', 'session.reconnect needs a page list, a node list and a dropped list', id);
      }
      // No `adopt` is read, because the body has none to read. A returning
      // client cannot ask for one side to be rebuilt from the other, whatever it
      // puts on the wire — which is what makes this frame safe to answer without
      // a person having chosen anything.
      return { ok: true, message: { ...envelope, kind, body: { fileKey, ...fileUrl, pages, nodes, dropped, unreadable } } };
    }
    case 'file.pair': {
      const fileKey = text(body.fileKey);
      const fileName = label(body.fileName);
      const fileUrl = parseFileUrl(body.fileUrl);
      const adopt: PageAdoption | null = memberOf(body.adopt, PAGE_ADOPTIONS) ? body.adopt : null;
      const pages = parseObservedPages(body.pages);
      const nodes = parseObservedNodes(body.nodes);
      const dropped = parseDroppedElements(body.dropped);
      const unreadable = parseUnreadableValues(body.unreadable);
      if (fileUrl === null) {
        return refuse('MalformedFrame', 'file.pair needs a readable link when it sends one', id);
      }
      if (fileKey === null || fileName === null || adopt === null || pages === null) {
        return refuse('MalformedFrame', 'file.pair needs a file key, a file name, an adoption side and a page list', id);
      }
      if (nodes === null || dropped === null || unreadable === null) {
        return refuse('MalformedFrame', 'file.pair needs a node list and a dropped list', id);
      }
      return {
        ok: true,
        message: { ...envelope, kind, body: { fileKey, fileName, ...fileUrl, adopt, pages, nodes, dropped, unreadable } },
      };
    }
    case 'file.state': {
      const state = parseObservedFile(body);
      const phase = parseWritePhase(body.phase);
      if (state === null || phase === null) {
        return refuse('MalformedFrame', 'file.state needs a file key, an observation time, a page list and a node list', id);
      }
      return { ok: true, message: { ...envelope, kind, body: { ...state, phase } } };
    }
    case 'file.written': {
      // A write report IS a file state, plus what the client managed to do with
      // what it was asked. Parsing the shared part once is what keeps the two
      // bodies from drifting into two different ideas of a reported file.
      const state = parseObservedFile(body);
      const applied = finite(body.applied);
      const created = parseCreatedNodes(body.created);
      const createdPages = parseCreatedPages(body.createdPages);
      const rejected = parseRejectedNodes(body.rejected);
      const rejectedPages = parseRejectedPages(body.rejectedPages);
      const writeId = parseWriteId(body.writeId);
      if (state === null || applied === null || created === null || createdPages === null) {
        return refuse('MalformedFrame', 'file.written needs a file state, a count and both created lists', id);
      }
      if (rejected === null || rejectedPages === null) {
        return refuse('MalformedFrame', 'file.written needs a rejected list and a rejected-pages list', id);
      }
      if (writeId === null) {
        return refuse('MalformedFrame', 'file.written may name the write it answers, but not with that', id);
      }
      return {
        ok: true,
        message: {
          ...envelope,
          kind,
          body: { ...state, ...writeId, applied, created, createdPages, rejected, rejectedPages },
        },
      };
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
  if (!memberOf(decoded.kind, HOST_MESSAGE_KINDS)) return null;
  const body = decoded.body;
  if (!isRecord(body)) return null;

  if (decoded.kind === 'file.write') {
    const fileKey = text(body.fileKey);
    const pages = parseFilePageOperations(body.pages);
    const operations = parsePageOperations(body.operations);
    // A write that does not say is committed, which is the safe direction: the
    // cost of an unnecessary commit is one undo entry, and the cost of a missed
    // one is a change the person cannot take back.
    const phase = parseWritePhase(body.phase);
    if (fileKey === null || pages === null || operations === null || phase === null) return null;
    return {
      channel: LOCAL_API_CHANNEL,
      protocolVersion: LOCAL_API_PROTOCOL_VERSION,
      id,
      kind: 'file.write',
      body: { fileKey, phase, pages, operations },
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
