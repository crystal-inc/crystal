/**
 * Documents domain types — document identity, snapshots, updates, versions, and the runtime-neutral
 * command envelope. This feature owns document lifecycle: command application, op-log, snapshots,
 * versioning, validation.
 *
 * SKELETON: type definitions only.
 *
 * ── Decomposition (spec §8.1) ─────────────────────────────────────────────────────────────────────
 *   document-model     — neutral node model + DocumentCommand/query types (NO Yjs)
 *   document-runtime    — runtime PORT: applyCommand / applyUpdate / createSnapshot (NO Yjs in sigs)
 *   document-yjs        — the ONLY Yjs-aware adapter, implementing document-runtime on Yjs
 *   document-protocol   — persisted/sync formats, versions, and deterministic migrations
 *
 * Today these live as a single feature + ports; the four-package split is the target. Crucially, NO
 * Yjs type appears in any type/port here — a Yjs update or state vector is an opaque
 * {@link BinaryUpdate} (`Uint8Array`). A future custom runtime is a new `DocumentRuntimePort`
 * implementation; everything above the port is untouched.
 */

/** Opaque, stable document id. Branded so a raw string can't be passed where a DocumentId is required. */
export type DocumentId = string & { readonly __brand: 'DocumentId' }

/** Opaque actor id (a user or a server/AI agent) credited with a command/update. */
export type ActorId = string & { readonly __brand: 'ActorId' }

/** Opaque id for a single applied command (deterministic, used for audit + idempotency). */
export type CommandId = string & { readonly __brand: 'CommandId' }

/** Opaque node id within a document (mirrors the engine's node id; not parsed here). */
export type NodeId = string & { readonly __brand: 'NodeId' }

/** Opaque binary CRDT payload — a Yjs update, state vector, or snapshot. NEVER a Yjs type here. */
export type BinaryUpdate = Uint8Array

/** Monotonic server-assigned ordinal per document; the op-log is ordered by this. */
export type ServerSeq = number

/** Current format components. No earlier format is supported until a migration is registered. */
export const CURRENT_DOCUMENT_SCHEMA_VERSION = 1 as const
export const CURRENT_DOCUMENT_PROTOCOL_VERSION = 1 as const

export interface DocumentFormatVersion {
  readonly documentSchemaVersion: number
  readonly protocolVersion: number
}

/**
 * A versioned snapshot of a document's full state. The `state` is an opaque encoded blob (Yjs full
 * state today); the version metadata is owned by the document-protocol boundary.
 */
export interface DocumentSnapshot {
  documentId: DocumentId
  /** Opaque encoded full document state (Yjs `encodeStateAsUpdate` today). */
  state: BinaryUpdate
  /** The server seq this snapshot was taken at — the op-log can be compacted up to here. */
  serverSeq: ServerSeq
  version: DocumentVersion
  createdAt: number
}

/**
 * Per-snapshot metadata. The two format versions evolve independently: schema migrations transform
 * the document model, while protocol migrations transform its persisted/sync envelope.
 */
export interface DocumentVersion extends DocumentFormatVersion {
  /** App build that produced this state (audit + migration diagnostics). */
  appVersion: string
  /** Where the state came from, including a deterministic protocol migration. */
  updateSource: UpdateSource
}

export type UpdateSource = 'edit' | 'import' | 'migration' | 'agent' | 'server'

/**
 * One entry in the document op-log: an opaque binary update plus the metadata needed for ordering,
 * audit, and resync. Raw-update sync and accepted commands both land here.
 */
export interface DocumentUpdate {
  documentId: DocumentId
  serverSeq: ServerSeq
  /** Opaque encoded CRDT diff (Yjs update). */
  update: BinaryUpdate
  actorId: ActorId
  /** Set when this update was produced by applying a typed command. */
  commandId: CommandId | null
  source: UpdateSource
  createdAt: number
}

/** A page-scoped insertion point for `insertNodes` (parent + ordering hint). */
export interface InsertTarget {
  pageId: string
  parentId: NodeId | null
  /** Fractional index / before-id ordering hint, opaque to this layer. */
  positionHint: string | null
}

/** A style patch applied by `setStyle` — opaque per-property values, validated by the runtime. */
export type StylePatch = Readonly<Record<string, unknown>>

// ── DocumentCommand: the runtime-neutral, typed mutation envelope (spec §8.2) ──────────────────────

/**
 * The typed command set. A command must NOT expose Yjs types and must be executable by ANY
 * `DocumentRuntime`. Commands are introduced incrementally — this is the target union; ordinary
 * interactive edits keep flowing as raw Yjs updates until promoted. Each variant is discriminated on
 * `kind`. `applyImport` + `agentAction` are the authority/audit-critical entries.
 */
export type DocumentCommand =
  | InsertNodesCommand
  | MoveNodeCommand
  | DeleteNodeCommand
  | SetStyleCommand
  | ApplyImportCommand
  | AgentActionCommand

interface DocumentCommandBase {
  /** Stable client-generated id for idempotency + audit correlation. */
  commandId: CommandId
  documentId: DocumentId
  actorId: ActorId
  /** Document version/seq the client based this command on (optimistic-concurrency check). */
  baseServerSeq: ServerSeq
}

export interface InsertNodesCommand extends DocumentCommandBase {
  kind: 'insertNodes'
  target: InsertTarget
  /** Opaque serialized node subtree(s) — the document-model node shape, not a Yjs type. */
  nodes: readonly Readonly<Record<string, unknown>>[]
}

export interface MoveNodeCommand extends DocumentCommandBase {
  kind: 'moveNode'
  nodeId: NodeId
  target: InsertTarget
}

export interface DeleteNodeCommand extends DocumentCommandBase {
  kind: 'deleteNode'
  nodeIds: readonly NodeId[]
}

export interface SetStyleCommand extends DocumentCommandBase {
  kind: 'setStyle'
  nodeIds: readonly NodeId[]
  patch: StylePatch
}

export interface ApplyImportCommand extends DocumentCommandBase {
  kind: 'applyImport'
  /** Where the imported tree lands. */
  target: InsertTarget
  /** Opaque normalized import tree. Large; forces a checkpoint. */
  tree: Readonly<Record<string, unknown>>
}

export interface AgentActionCommand extends DocumentCommandBase {
  kind: 'agentAction'
  /** The agent-tool name that produced this action (audit). */
  tool: string
  /** Opaque structured action payload the runtime interprets into node mutations. */
  action: Readonly<Record<string, unknown>>
}

/** Discriminator union of all command kinds — handy for exhaustive switches in the runtime. */
export type DocumentCommandKind = DocumentCommand['kind']

/**
 * Deterministic result of applying a command (spec §8.2). Produces the audit-relevant identifiers +
 * the resulting update reference. `inverse` is optional/runtime-dependent (interactive undo currently
 * uses the client's Yjs UndoManager).
 */
export interface CommandResult {
  commandId: CommandId
  documentId: DocumentId
  actorId: ActorId
  /** The seq assigned to the update this command produced. */
  serverSeq: ServerSeq
  /** Reference to the op-log update this command produced. */
  update: DocumentUpdate
  /** Optional inverse metadata where the runtime can produce it. */
  inverse: BinaryUpdate | null
}

/** Coarse acceptance decision for a raw (non-command) update before it touches the authoritative doc. */
export interface RawUpdateDecision {
  accepted: boolean
  reason: 'too-large' | 'forbidden' | 'rate-limited' | 'malformed' | null
}
