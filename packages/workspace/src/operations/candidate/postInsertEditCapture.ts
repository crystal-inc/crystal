import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph, SceneGraphLike } from '@repo/engine/scene';
import { deepFreeze, hashCanonicalJsonValue } from '@repo/shared';
import type * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type {
  AtomicHistoryLifecycleEvent,
  AtomicRedoScope,
} from '../../undo/Undo';
import {
  hashCandidateCommitReceipt,
  parseCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from './candidateCommitContracts';
import { candidateCommitLedgerFor } from './candidateCommitLedger';
import {
  verifyPostInsertEditCaptureBaselineAuthority,
  type PostInsertEditCaptureBaselineAuthority,
} from './postInsertEditCaptureBaseline';
import {
  POST_INSERT_EDIT_BATCH_CONTRACT_HASH,
  POST_INSERT_EDIT_CAPTURE_LIMITS,
  POST_INSERT_EDIT_CATEGORIES,
  parsePostInsertEditBatch,
  type PostInsertEditBatchV1,
  type PostInsertEditCategoryV1,
  type PostInsertEditSourceV1,
  type PostInsertEditStopReasonV1,
} from './postInsertEditContract';
import {
  hashProjectedPostInsertEditPrivacy,
  projectPostInsertEditNode,
  projectPostInsertEditPrivacy,
  summarizePostInsertEditNodeChanges,
  type PostInsertEditNodeProjectionV1,
} from './postInsertEditPrivacyProjection';

export interface PostInsertEditClockPort {
  now(): number;
}

export interface PostInsertEditSinkPort {
  write(batch: PostInsertEditBatchV1): Promise<void>;
}

export type PostInsertEditFlushStatusV1 =
  'disabled' | 'empty' | 'delivered' | 'retry-pending' | 'stopped';

export interface PostInsertEditFlushResultV1 {
  readonly status: PostInsertEditFlushStatusV1;
  readonly pendingBatchCount: number;
  readonly droppedTransactionCount: number;
  readonly stopReason: PostInsertEditStopReasonV1 | null;
}

export type PostInsertEditCloseResultV1 = PostInsertEditFlushResultV1;

export interface PostInsertEditCaptureSession {
  readonly enabled: boolean;
  flush(): Promise<PostInsertEditFlushResultV1>;
  close(): Promise<PostInsertEditCloseResultV1>;
}

export interface CreatePostInsertEditCaptureSessionInput {
  readonly consent: 'granted' | 'denied';
  readonly workspace: WorkspaceDoc;
  readonly runId: string;
  readonly decisionHash: string;
  readonly receipt: CandidateCommitReceiptV1;
  readonly baselineAuthority: PostInsertEditCaptureBaselineAuthority;
  readonly capturePolicyHash: string;
  readonly sessionId: string;
  readonly clock: PostInsertEditClockPort;
  readonly sink: PostInsertEditSinkPort;
  readonly signal?: AbortSignal;
}

interface BatchAccumulator {
  privacyProjectionBeforeHash: string;
  privacyProjectionAfterHash: string;
  transactionCount: number;
  sourceCounts: { direct: number; undo: number; redo: number };
  nodeCounts: {
    added: number;
    removed: number;
    movedOrReparented: number;
    changed: number;
  };
  categoryCounts: Record<PostInsertEditCategoryV1, number>;
  startedElapsedMs: number;
  endedElapsedMs: number;
}

interface CapturedObservation {
  readonly summary: ReturnType<typeof summarizePostInsertEditNodeChanges>;
  readonly source: PostInsertEditSourceV1;
  readonly elapsed: number;
  readonly privacyProjectionBeforeHash: string;
  readonly privacyProjectionAfterHash: string;
  readonly rootDeleted: boolean;
}

interface StagedAtomicObservations {
  readonly scope: AtomicRedoScope;
  readonly observations: CapturedObservation[];
  overflow: boolean;
}

interface AttributionSnapshot {
  readonly nodes: ReadonlyMap<string, BaseNode>;
  readonly ids: ReadonlySet<string>;
}

interface AttributionTransition {
  readonly after: ReadonlyMap<string, BaseNode>;
  readonly ids: ReadonlySet<string>;
  readonly projectionDirtyIds: ReadonlySet<string>;
  readonly relevant: boolean;
  readonly rootDeleted: boolean;
  readonly overflow: boolean;
}

interface CapturedAbortSignalPort {
  readonly aborted: boolean;
  add(handler: () => void): void;
  remove(handler: () => void): void;
}

type CapturedAbortSignalState =
  | {
      readonly valid: true;
      readonly port: CapturedAbortSignalPort | null;
    }
  | {
      readonly valid: false;
      readonly port: null;
    };

type AttributionGraph = Pick<SceneGraphLike, 'getNode' | 'getChildIds'>;

const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const reflectApply = Reflect.apply;
const arrayPush = Array.prototype.push;
const arrayShift = Array.prototype.shift;
const INPUT_REQUIRED_KEYS = Object.freeze([
  'consent',
  'workspace',
  'runId',
  'decisionHash',
  'receipt',
  'baselineAuthority',
  'capturePolicyHash',
  'sessionId',
  'clock',
  'sink',
] as const);
const INPUT_OPTIONAL_KEYS = Object.freeze(['signal'] as const);

function captureInputEnvelope(
  input: CreatePostInsertEditCaptureSessionInput,
): CreatePostInsertEditCaptureSessionInput {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw captureAuthorityError();
    }
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) {
      throw captureAuthorityError();
    }
    const descriptors = Object.getOwnPropertyDescriptors(input);
    const actualKeys = Reflect.ownKeys(descriptors);
    if (actualKeys.some((key) => typeof key !== 'string')) {
      throw captureAuthorityError();
    }
    const hasSignal = Object.prototype.hasOwnProperty.call(
      descriptors,
      'signal',
    );
    const expectedKeys: readonly string[] = hasSignal
      ? [...INPUT_REQUIRED_KEYS, ...INPUT_OPTIONAL_KEYS]
      : INPUT_REQUIRED_KEYS;
    const sortedActual = (actualKeys as string[]).sort();
    const sortedExpected = [...expectedKeys].sort();
    if (
      sortedActual.length !== sortedExpected.length ||
      sortedActual.some((key, index) => key !== sortedExpected[index])
    ) {
      throw captureAuthorityError();
    }
    const captured: Record<string, unknown> = {};
    for (const key of expectedKeys) {
      const descriptor = descriptors[key];
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) {
        throw captureAuthorityError();
      }
      captured[key] = descriptor.value;
    }
    return Object.freeze(
      captured,
    ) as unknown as CreatePostInsertEditCaptureSessionInput;
  } catch {
    throw captureAuthorityError();
  }
}

function captureClockNow(clock: PostInsertEditClockPort): () => number {
  try {
    const now = clock.now;
    if (typeof now !== 'function') return () => Number.NaN;
    return () => reflectApply(now, clock, []) as number;
  } catch {
    return () => Number.NaN;
  }
}

function captureSinkWrite(
  sink: PostInsertEditSinkPort,
): (batch: PostInsertEditBatchV1) => Promise<void> {
  try {
    const write = sink.write;
    if (typeof write !== 'function') {
      return async () => {
        throw new Error('Post-insert edit sink unavailable');
      };
    }
    return (batch) => reflectApply(write, sink, [batch]) as Promise<void>;
  } catch {
    return async () => {
      throw new Error('Post-insert edit sink unavailable');
    };
  }
}

function captureAbortSignal(
  signal: AbortSignal | undefined,
): CapturedAbortSignalState {
  if (signal === undefined) return { valid: true, port: null };
  try {
    const aborted = signal.aborted;
    const addEventListener = signal.addEventListener;
    const removeEventListener = signal.removeEventListener;
    if (
      typeof aborted !== 'boolean' ||
      typeof addEventListener !== 'function' ||
      typeof removeEventListener !== 'function'
    ) {
      return { valid: false, port: null };
    }
    return {
      valid: true,
      port: Object.freeze({
        aborted,
        add(handler: () => void) {
          reflectApply(addEventListener, signal, [
            'abort',
            handler,
            { once: true },
          ]);
        },
        remove(handler: () => void) {
          reflectApply(removeEventListener, signal, ['abort', handler]);
        },
      }),
    };
  } catch {
    return { valid: false, port: null };
  }
}

function disabledResult(): PostInsertEditFlushResultV1 {
  return deepFreeze({
    status: 'disabled' as const,
    pendingBatchCount: 0,
    droppedTransactionCount: 0,
    stopReason: null,
  });
}

function disabledSession(): PostInsertEditCaptureSession {
  const result = disabledResult();
  return Object.freeze({
    enabled: false,
    flush: async () => result,
    close: async () => result,
  });
}

function captureAuthorityError(): Error {
  return new Error('Invalid post-insert edit capture authority');
}

function attributedNodeLimitError(): Error {
  return new Error('Post-insert edit attributed node limit exceeded');
}

function assertIdentifier(value: string): void {
  if (!IDENTIFIER_PATTERN.test(value)) throw captureAuthorityError();
}

function assertDigest(value: string): void {
  if (!SHA256_PATTERN.test(value)) throw captureAuthorityError();
}

export function hashCreatedRootNodeIds(rootNodeIds: readonly string[]): string {
  const ids = [...rootNodeIds].sort();
  if (
    ids.length === 0 ||
    ids.some((id) => !IDENTIFIER_PATTERN.test(id)) ||
    ids.some((id, index) => index > 0 && id === ids[index - 1])
  ) {
    throw captureAuthorityError();
  }
  return hashCanonicalJsonValue({
    domain: 'candidate-created-root-node-ids-v1',
    value: ids,
  });
}

/** @internal Bounded linear authority traversal used by capture and its tests. */
export function snapshotPostInsertEditAttributedNodes(
  graph: AttributionGraph,
  rootIds: readonly string[],
): AttributionSnapshot {
  const nodes = new Map<string, BaseNode>();
  const scheduled = new Set<string>();
  const queue: string[] = [];
  const schedule = (id: string): void => {
    if (scheduled.has(id)) return;
    if (scheduled.size >= POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes) {
      throw attributedNodeLimitError();
    }
    scheduled.add(id);
    reflectApply(arrayPush, queue, [id]);
  };
  for (const rootId of rootIds) schedule(rootId);
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index]!;
    const node = graph.getNode(id);
    if (!node) throw captureAuthorityError();
    nodes.set(id, node);
    for (const childId of graph.getChildIds(id)) schedule(childId);
  }
  return { nodes, ids: scheduled };
}

function transitionAttributedNodes(
  graph: AttributionGraph,
  before: ReadonlyMap<string, BaseNode>,
  attributedIds: ReadonlySet<string>,
  rootIds: ReadonlySet<string>,
  dirtyIds: ReadonlySet<string>,
): AttributionTransition {
  let relevant = false;
  let rootDeleted = false;
  const seeds: string[] = [];
  const seedIds = new Set<string>();
  for (const id of dirtyIds) {
    if (attributedIds.has(id)) {
      relevant = true;
      if (rootIds.has(id) && graph.getNode(id) === undefined) {
        rootDeleted = true;
      }
      continue;
    }
    const node = graph.getNode(id);
    if (
      node?.parentId !== null &&
      node?.parentId !== undefined &&
      attributedIds.has(node.parentId)
    ) {
      relevant = true;
      seedIds.add(id);
      reflectApply(arrayPush, seeds, [id]);
    }
  }
  if (!relevant) {
    return {
      after: before,
      ids: attributedIds,
      projectionDirtyIds: new Set(),
      relevant: false,
      rootDeleted: false,
      overflow: false,
    };
  }

  const newNodes = new Map<string, BaseNode>();
  for (let index = 0; index < seeds.length; index += 1) {
    const id = seeds[index]!;
    if (attributedIds.has(id) || newNodes.has(id)) continue;
    if (
      attributedIds.size + newNodes.size >=
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes
    ) {
      return {
        after: before,
        ids: attributedIds,
        projectionDirtyIds: new Set(),
        relevant: true,
        rootDeleted,
        overflow: true,
      };
    }
    const node = graph.getNode(id);
    if (!node) continue;
    newNodes.set(id, node);
    for (const childId of graph.getChildIds(id)) {
      if (
        !attributedIds.has(childId) &&
        !newNodes.has(childId) &&
        !seedIds.has(childId)
      ) {
        seedIds.add(childId);
        reflectApply(arrayPush, seeds, [childId]);
      }
    }
  }

  const nextIds = new Set(attributedIds);
  for (const id of newNodes.keys()) nextIds.add(id);
  const after = new Map(before);
  for (const id of dirtyIds) {
    if (!nextIds.has(id)) continue;
    const node = newNodes.get(id) ?? graph.getNode(id);
    if (node) after.set(id, node);
    else after.delete(id);
  }
  for (const [id, node] of newNodes) after.set(id, node);
  const projectionDirtyIds = new Set<string>();
  for (const id of dirtyIds) {
    if (nextIds.has(id) || before.has(id)) projectionDirtyIds.add(id);
  }
  for (const id of newNodes.keys()) projectionDirtyIds.add(id);
  return {
    after,
    ids: nextIds,
    projectionDirtyIds,
    relevant: true,
    rootDeleted,
    overflow: false,
  };
}

function privacyProjectionMap(
  projection: readonly PostInsertEditNodeProjectionV1[],
): ReadonlyMap<string, PostInsertEditNodeProjectionV1> {
  return new Map(projection.map((node) => [node.id, node]));
}

function hashPrivacyProjectionMap(
  projection: ReadonlyMap<string, PostInsertEditNodeProjectionV1>,
): string {
  return hashProjectedPostInsertEditPrivacy([...projection.values()]);
}

function advancePrivacyProjection(
  before: ReadonlyMap<string, PostInsertEditNodeProjectionV1>,
  afterNodes: ReadonlyMap<string, BaseNode>,
  dirtyIds: ReadonlySet<string>,
): ReadonlyMap<string, PostInsertEditNodeProjectionV1> {
  const after = new Map(before);
  for (const id of dirtyIds) {
    const node = afterNodes.get(id);
    if (node) after.set(id, projectPostInsertEditNode(node));
    else after.delete(id);
  }
  return after;
}

function emptyCategoryCounts(): Record<PostInsertEditCategoryV1, number> {
  return Object.fromEntries(
    POST_INSERT_EDIT_CATEGORIES.map((category) => [category, 0]),
  ) as Record<PostInsertEditCategoryV1, number>;
}

function verifyAuthority(input: CreatePostInsertEditCaptureSessionInput): {
  receiptHash: string;
  rootIds: readonly string[];
  rootIdsHash: string;
  graph: SceneGraph;
  baseline: ReadonlyMap<string, BaseNode>;
  attributedIds: ReadonlySet<string>;
  privacyBaseline: ReadonlyMap<string, PostInsertEditNodeProjectionV1>;
  privacyBaselineHash: string;
} {
  try {
    assertIdentifier(input.runId);
    assertIdentifier(input.sessionId);
    assertDigest(input.decisionHash);
    assertDigest(input.capturePolicyHash);
    const suppliedReceipt = parseCandidateCommitReceipt(input.receipt);
    const receipt = candidateCommitLedgerFor(input.workspace).readReceipt(
      suppliedReceipt.commitIdempotencyKey,
    );
    if (
      receipt === null ||
      hashCandidateCommitReceipt(receipt) !==
        hashCandidateCommitReceipt(suppliedReceipt) ||
      receipt.decisionHash !== input.decisionHash
    ) {
      throw captureAuthorityError();
    }
    if (
      !verifyPostInsertEditCaptureBaselineAuthority({
        authority: input.baselineAuthority,
        workspace: input.workspace,
        receipt,
      })
    ) {
      throw captureAuthorityError();
    }
    const roots = [...receipt.createdRootNodeIds];
    const pages = [...input.workspace.getPages()];
    let authorityPageId: string | null = null;
    for (const rootId of roots) {
      const matches = pages.filter(
        (page) => page.sceneGraph.getNode(rootId) !== undefined,
      );
      if (matches.length !== 1) throw captureAuthorityError();
      if (authorityPageId === null) authorityPageId = matches[0]!.id;
      if (authorityPageId !== matches[0]!.id) throw captureAuthorityError();
    }
    if (authorityPageId === null) throw captureAuthorityError();
    const page = input.workspace.getPage(authorityPageId);
    if (!page) throw captureAuthorityError();
    const attribution = snapshotPostInsertEditAttributedNodes(
      page.sceneGraph,
      roots,
    );
    const privacyProjection = projectPostInsertEditPrivacy(attribution.nodes);
    const privacyBaseline = privacyProjectionMap(privacyProjection);
    return {
      receiptHash: hashCandidateCommitReceipt(receipt),
      rootIds: deepFreeze(roots),
      rootIdsHash: hashCreatedRootNodeIds(roots),
      graph: page.sceneGraph,
      baseline: attribution.nodes,
      attributedIds: attribution.ids,
      privacyBaseline,
      privacyBaselineHash:
        hashProjectedPostInsertEditPrivacy(privacyProjection),
    };
  } catch {
    throw captureAuthorityError();
  }
}

class EnabledCaptureSession implements PostInsertEditCaptureSession {
  readonly enabled = true;
  private readonly workspace: WorkspaceDoc;
  private readonly ydoc: WorkspaceDoc['ydoc'];
  private readonly graph: SceneGraph;
  private readonly rootIds: ReadonlySet<string>;
  private readonly runId: string;
  private readonly decisionHash: string;
  private readonly receiptHash: string;
  private readonly rootIdsHash: string;
  private readonly capturePolicyHash: string;
  private readonly sessionId: string;
  private readonly clockNow: () => number;
  private readonly sinkWrite: (batch: PostInsertEditBatchV1) => Promise<void>;
  private readonly abortSignal: CapturedAbortSignalPort | null;
  private readonly abortHandler: () => void;
  private readonly afterTransactionHandler: (
    transaction: Y.Transaction,
  ) => void;
  private readonly destroyHandler: () => void;
  private sceneUnsubscribe: (() => void) | null = null;
  private atomicLifecycleUnsubscribe: (() => void) | null = null;
  private readonly dirtyIds = new Set<string>();
  private baseline: ReadonlyMap<string, BaseNode>;
  private attributedIds: Set<string>;
  private privacyBaseline: ReadonlyMap<string, PostInsertEditNodeProjectionV1>;
  private privacyBaselineHash: string;
  private stagedAtomic: StagedAtomicObservations | null = null;
  private attributionOverflowPending = false;
  private accumulator: BatchAccumulator | null = null;
  private readonly pending: PostInsertEditBatchV1[] = [];
  private deliveryTail: Promise<void> = Promise.resolve();
  private deliveryFailed = false;
  private abortListenerAttached = false;
  private detached = false;
  private stopReason: PostInsertEditStopReasonV1 | null = null;
  private droppedTransactionCount = 0;
  private includedTransactionCount = 0;
  private sequence = 0;
  private readonly startedAt: number;
  private lastNow: number;

  constructor(
    input: CreatePostInsertEditCaptureSessionInput,
    authority: ReturnType<typeof verifyAuthority>,
  ) {
    this.workspace = input.workspace;
    this.ydoc = input.workspace.ydoc;
    this.graph = authority.graph;
    this.rootIds = new Set(authority.rootIds);
    this.runId = input.runId;
    this.decisionHash = input.decisionHash;
    this.receiptHash = authority.receiptHash;
    this.rootIdsHash = authority.rootIdsHash;
    this.capturePolicyHash = input.capturePolicyHash;
    this.sessionId = input.sessionId;
    this.clockNow = captureClockNow(input.clock);
    this.sinkWrite = captureSinkWrite(input.sink);
    const capturedAbortSignal = captureAbortSignal(input.signal);
    this.abortSignal = capturedAbortSignal.port;
    this.baseline = authority.baseline;
    this.attributedIds = new Set(authority.attributedIds);
    this.privacyBaseline = authority.privacyBaseline;
    this.privacyBaselineHash = authority.privacyBaselineHash;
    this.abortHandler = () => this.stop('aborted', true);
    this.destroyHandler = () => this.stop('workspace-destroyed', true);
    this.afterTransactionHandler = (transaction) => {
      let source: PostInsertEditSourceV1 | null = null;
      try {
        source = this.classifySource(transaction);
        this.afterTransaction(source, transaction);
      } catch {
        if (source !== null) this.droppedTransactionCount += 1;
        this.stop('internal-error', true);
      }
    };
    let startedAt: number;
    try {
      startedAt = this.clockNow();
    } catch {
      startedAt = Number.NaN;
    }
    this.startedAt = startedAt;
    this.lastNow = startedAt;
    if (!Number.isFinite(startedAt)) {
      this.stopReason = 'invalid-clock';
      return;
    }
    if (!capturedAbortSignal.valid) {
      this.stopReason = 'internal-error';
      return;
    }
    if (this.abortSignal?.aborted) {
      this.stopReason = 'aborted';
      return;
    }
    this.sceneUnsubscribe = this.graph.subscribeAll((ids) => {
      for (const id of ids) this.dirtyIds.add(id);
    });
    this.atomicLifecycleUnsubscribe =
      this.workspace.undo.subscribeAtomicHistoryLifecycle((event) =>
        this.afterAtomicLifecycle(event),
      );
    this.ydoc.on('afterTransaction', this.afterTransactionHandler);
    this.ydoc.on('destroy', this.destroyHandler);
    if (this.abortSignal) {
      this.abortListenerAttached = true;
      try {
        this.abortSignal.add(this.abortHandler);
      } catch {
        this.stop('internal-error', false);
      }
    }
  }

  async flush(): Promise<PostInsertEditFlushResultV1> {
    this.enforceLifetime();
    this.finalizeAccumulator(this.stopReason, false);
    await this.deliveryTail;
    if (this.pending.length > 0) await this.attemptDelivery();
    return this.result();
  }

  async close(): Promise<PostInsertEditCloseResultV1> {
    this.enforceLifetime();
    if (this.stopReason === null) this.stop('explicit-close', false);
    this.finalizeAccumulator(this.stopReason, false);
    await this.deliveryTail;
    if (this.pending.length > 0) await this.attemptDelivery();
    return this.result();
  }

  private classifySource(
    transaction: Y.Transaction,
  ): PostInsertEditSourceV1 | null {
    const history = this.workspace.undo.activeHistoryAction;
    if (!transaction.local) return null;
    if (history === 'undo' || history === 'redo') return history;
    if (
      history === null &&
      this.workspace.undo.manager.trackedOrigins.has(transaction.origin)
    ) {
      return 'direct';
    }
    return null;
  }

  private afterTransaction(
    source: PostInsertEditSourceV1 | null,
    transaction: Y.Transaction,
  ): void {
    if (this.stopReason !== null) return;
    const history = this.workspace.undo.activeHistoryAction;
    const dirtyIds = new Set(this.dirtyIds);
    this.dirtyIds.clear();
    const textContentChangedIds = this.textContentChangedIds(
      transaction,
      this.baseline,
      this.baseline,
    );
    for (const id of textContentChangedIds) dirtyIds.add(id);
    if (dirtyIds.size === 0) return;

    const before = this.baseline;
    const transition = transitionAttributedNodes(
      this.graph,
      before,
      this.attributedIds,
      this.rootIds,
      dirtyIds,
    );
    const atomicScope =
      source === 'direct' ? this.workspace.undo.activeAtomicHistoryScope : null;
    if (transition.overflow) {
      if (source === null) {
        this.attributionOverflowPending = true;
      } else if (atomicScope) {
        this.stageAtomicOverflow(atomicScope);
      } else {
        this.droppedTransactionCount += 1;
        this.stop('attributed-node-limit', true);
      }
      return;
    }
    const privacyBefore = this.privacyBaseline;
    const privacyBeforeHash = this.privacyBaselineHash;
    const privacyAfter = advancePrivacyProjection(
      privacyBefore,
      transition.after,
      transition.projectionDirtyIds,
    );
    const privacyAfterHash = hashPrivacyProjectionMap(privacyAfter);
    this.baseline = transition.after;
    this.attributedIds = new Set(transition.ids);
    this.privacyBaseline = privacyAfter;
    this.privacyBaselineHash = privacyAfterHash;

    if (source === null) {
      if (history !== 'rollback' && transition.rootDeleted) {
        this.stop('root-deleted', true);
      }
      return;
    }
    if (!transition.relevant) return;
    if (this.attributionOverflowPending) {
      this.droppedTransactionCount += 1;
      this.stop('attributed-node-limit', true);
      return;
    }

    const elapsed = this.readElapsed();
    if (elapsed === null) {
      this.droppedTransactionCount += 1;
      this.stop('invalid-clock', true);
      return;
    }
    if (elapsed > POST_INSERT_EDIT_CAPTURE_LIMITS.maxDurationMs) {
      this.droppedTransactionCount += 1;
      this.stop('duration-limit', true);
      return;
    }
    const summary = summarizePostInsertEditNodeChanges(
      before,
      transition.after,
      this.attributedIds,
      privacyBefore,
      privacyAfter,
      textContentChangedIds,
    );
    const changedCount =
      summary.nodeCounts.added +
      summary.nodeCounts.removed +
      summary.nodeCounts.movedOrReparented +
      summary.nodeCounts.changed;
    if (changedCount === 0) return;
    const observation: CapturedObservation = {
      summary,
      source,
      elapsed,
      privacyProjectionBeforeHash: privacyBeforeHash,
      privacyProjectionAfterHash: privacyAfterHash,
      rootDeleted: transition.rootDeleted,
    };
    if (atomicScope) this.stageAtomicObservation(atomicScope, observation);
    else this.commitObservation(observation);
  }

  /**
   * Compare only Yjs type identities from the current transaction. This records that an
   * attributed text component changed without reading, hashing, or emitting its text.
   */
  private textContentChangedIds(
    transaction: Y.Transaction,
    before: ReadonlyMap<string, BaseNode>,
    after: ReadonlyMap<string, BaseNode>,
  ): ReadonlySet<string> {
    const ids = new Set<string>();
    const changedTypes = new Set<unknown>();
    for (const type of transaction.changed.keys()) changedTypes.add(type);
    for (const type of transaction.changedParentTypes.keys())
      changedTypes.add(type);
    for (const id of this.attributedIds) {
      const beforeText = before.get(id)?.components.text?.doc;
      const afterText = after.get(id)?.components.text?.doc;
      if (
        (beforeText && changedTypes.has(beforeText)) ||
        (afterText && afterText !== beforeText && changedTypes.has(afterText))
      ) {
        ids.add(id);
      }
    }
    return ids;
  }

  private readElapsed(): number | null {
    let now: number;
    try {
      now = this.clockNow();
    } catch {
      return null;
    }
    if (!Number.isFinite(now) || now < this.lastNow || now < this.startedAt)
      return null;
    this.lastNow = now;
    return now - this.startedAt;
  }

  private enforceLifetime(): void {
    if (this.stopReason !== null) return;
    const elapsed = this.readElapsed();
    if (elapsed === null) this.stop('invalid-clock', false);
    else if (elapsed > POST_INSERT_EDIT_CAPTURE_LIMITS.maxDurationMs) {
      this.stop('duration-limit', false);
    }
  }

  private stageAtomicObservation(
    scope: AtomicRedoScope,
    observation: CapturedObservation,
  ): void {
    if (this.stagedAtomic === null) {
      this.stagedAtomic = { scope, observations: [], overflow: false };
    }
    if (this.stagedAtomic.scope !== scope) {
      this.droppedTransactionCount += 1;
      this.stop('internal-error', true);
      return;
    }
    reflectApply(arrayPush, this.stagedAtomic.observations, [observation]);
  }

  private stageAtomicOverflow(scope: AtomicRedoScope): void {
    if (this.stagedAtomic === null) {
      this.stagedAtomic = { scope, observations: [], overflow: true };
      return;
    }
    if (this.stagedAtomic.scope !== scope) {
      this.droppedTransactionCount += 1;
      this.stop('internal-error', true);
      return;
    }
    this.stagedAtomic.overflow = true;
  }

  private afterAtomicLifecycle(event: AtomicHistoryLifecycleEvent): void {
    const staged = this.stagedAtomic;
    if (!staged || staged.scope !== event.scope) return;
    this.stagedAtomic = null;
    if (event.outcome === 'rolled-back' || this.stopReason !== null) return;
    for (const observation of staged.observations) {
      if (this.stopReason !== null) break;
      this.commitObservation(observation);
    }
    if (staged.overflow && this.stopReason === null) {
      this.droppedTransactionCount += 1;
      this.stop('attributed-node-limit', true);
    }
  }

  private commitObservation(observation: CapturedObservation): void {
    if (!this.accumulator) {
      this.accumulator = {
        privacyProjectionBeforeHash: observation.privacyProjectionBeforeHash,
        privacyProjectionAfterHash: observation.privacyProjectionAfterHash,
        transactionCount: 0,
        sourceCounts: { direct: 0, undo: 0, redo: 0 },
        nodeCounts: { added: 0, removed: 0, movedOrReparented: 0, changed: 0 },
        categoryCounts: emptyCategoryCounts(),
        startedElapsedMs: observation.elapsed,
        endedElapsedMs: observation.elapsed,
      };
    }
    const accumulator = this.accumulator;
    accumulator.privacyProjectionAfterHash =
      observation.privacyProjectionAfterHash;
    accumulator.transactionCount += 1;
    accumulator.sourceCounts[observation.source] += 1;
    accumulator.nodeCounts.added += observation.summary.nodeCounts.added;
    accumulator.nodeCounts.removed += observation.summary.nodeCounts.removed;
    accumulator.nodeCounts.movedOrReparented +=
      observation.summary.nodeCounts.movedOrReparented;
    accumulator.nodeCounts.changed += observation.summary.nodeCounts.changed;
    for (const category of POST_INSERT_EDIT_CATEGORIES) {
      accumulator.categoryCounts[category] +=
        observation.summary.categoryCounts[category];
    }
    accumulator.endedElapsedMs = observation.elapsed;
    this.includedTransactionCount += 1;

    if (observation.rootDeleted) {
      this.stop('root-deleted', true);
      return;
    }
    if (
      accumulator.transactionCount >=
      POST_INSERT_EDIT_CAPTURE_LIMITS.transactionsPerBatch
    ) {
      this.finalizeAccumulator(null, true);
      if (this.stopReason !== null) return;
    }
    if (
      this.includedTransactionCount >=
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxTransactions
    ) {
      this.stop('transaction-limit', true);
      return;
    }
  }

  private finalizeAccumulator(
    reason: PostInsertEditStopReasonV1 | null,
    schedule: boolean,
  ): void {
    const accumulator = this.accumulator;
    if (!accumulator) return;
    this.accumulator = null;
    if (this.sequence >= POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatches) {
      this.droppedTransactionCount += accumulator.transactionCount;
      this.stop(
        this.deliveryFailed &&
          this.pending.length >= POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatches
          ? 'delivery-overflow'
          : 'batch-limit',
        false,
      );
      return;
    }
    const terminalReason =
      reason ??
      (this.sequence === POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatches - 1
        ? this.deliveryFailed &&
          this.pending.length >= POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatches - 1
          ? 'delivery-overflow'
          : 'batch-limit'
        : null);
    try {
      const body = {
        schemaVersion: 1 as const,
        captureContractHash: POST_INSERT_EDIT_BATCH_CONTRACT_HASH,
        capturePolicyHash: this.capturePolicyHash,
        sessionId: this.sessionId,
        runId: this.runId,
        decisionHash: this.decisionHash,
        receiptHash: this.receiptHash,
        createdRootNodeIdsHash: this.rootIdsHash,
        sequence: this.sequence,
        transactionCount: accumulator.transactionCount,
        sourceCounts: accumulator.sourceCounts,
        nodeCounts: accumulator.nodeCounts,
        categoryCounts: accumulator.categoryCounts,
        privacyProjectionBeforeHash: accumulator.privacyProjectionBeforeHash,
        privacyProjectionAfterHash: accumulator.privacyProjectionAfterHash,
        startedElapsedMs: accumulator.startedElapsedMs,
        endedElapsedMs: accumulator.endedElapsedMs,
        truncated: terminalReason !== null,
        droppedTransactionCount: this.droppedTransactionCount,
        stopReason: terminalReason,
      };
      const batchHash = hashCanonicalJsonValue({
        domain: 'post-insert-edit-batch-v1',
        value: body,
      });
      const batch = parsePostInsertEditBatch({ ...body, batchHash });
      if (terminalReason !== null && this.stopReason === null) {
        this.stopReason = terminalReason;
        this.stagedAtomic = null;
        this.detach();
      }
      reflectApply(arrayPush, this.pending, [batch]);
      this.sequence += 1;
      if (schedule) this.scheduleDelivery();
    } catch {
      this.droppedTransactionCount += accumulator.transactionCount;
      this.stop('batch-byte-limit', false);
    }
  }

  private scheduleDelivery(): void {
    this.deliveryTail = this.deliveryTail
      .then(() => this.deliverPending())
      .catch(() => undefined);
  }

  private async attemptDelivery(): Promise<void> {
    this.deliveryTail = this.deliveryTail
      .then(() => this.deliverPending())
      .catch(() => undefined);
    await this.deliveryTail;
  }

  private async deliverPending(): Promise<void> {
    this.deliveryFailed = false;
    while (this.pending.length > 0) {
      const batch = this.pending[0]!;
      try {
        await this.sinkWrite(batch);
      } catch {
        this.deliveryFailed = true;
        return;
      }
      reflectApply(arrayShift, this.pending, []);
    }
  }

  private stop(reason: PostInsertEditStopReasonV1, schedule: boolean): void {
    if (this.stopReason !== null) return;
    this.stopReason = reason;
    this.stagedAtomic = null;
    this.detach();
    const hadAccumulator = this.accumulator !== null;
    this.finalizeAccumulator(reason, schedule);
    if (schedule && !hadAccumulator && this.pending.length > 0) {
      this.scheduleDelivery();
    }
  }

  private detach(): void {
    if (this.detached) return;
    this.detached = true;
    this.ydoc.off('afterTransaction', this.afterTransactionHandler);
    this.ydoc.off('destroy', this.destroyHandler);
    this.sceneUnsubscribe?.();
    this.sceneUnsubscribe = null;
    this.atomicLifecycleUnsubscribe?.();
    this.atomicLifecycleUnsubscribe = null;
    this.dirtyIds.clear();
    if (this.abortListenerAttached) {
      this.abortListenerAttached = false;
      try {
        this.abortSignal?.remove(this.abortHandler);
      } catch {
        // The detached state is authoritative even for a hostile signal port.
      }
    }
  }

  private result(): PostInsertEditFlushResultV1 {
    let status: PostInsertEditFlushStatusV1;
    if (this.pending.length > 0 || this.deliveryFailed)
      status = 'retry-pending';
    else if (this.stopReason !== null) status = 'stopped';
    else if (this.sequence === 0) status = 'empty';
    else status = 'delivered';
    return deepFreeze({
      status,
      pendingBatchCount: this.pending.length,
      droppedTransactionCount: this.droppedTransactionCount,
      stopReason: this.stopReason,
    });
  }
}

export function createPostInsertEditCaptureSession(
  input: CreatePostInsertEditCaptureSessionInput,
): PostInsertEditCaptureSession {
  const captured = captureInputEnvelope(input);
  if (captured.consent === 'denied') return disabledSession();
  if (captured.consent !== 'granted') throw captureAuthorityError();
  const authority = verifyAuthority(captured);
  return new EnabledCaptureSession(captured, authority);
}
