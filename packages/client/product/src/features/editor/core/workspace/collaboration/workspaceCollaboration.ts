import {
  MAX_COLLABORATION_SELECTED_NODES,
  CollaborationServerFrameSchema,
  CollaborationGestureSchema,
  CollaborationStateSchema,
  type CollaborationGesture,
  type CollaborationGestureAssociation,
  type CollaborationParticipant,
  type CollaborationReceipt,
  type CollaborationServerFrame,
  type CollaborationState,
  type CollaborationView,
  type CollaborationTextSelection,
} from '@repo/api-contracts';
import { createCacheScope } from '@repo/shared';
import type {
  AuthoredScenePreview,
  AuthoredDocumentPreview,
  GesturePresence,
  LocalViewState,
  RemoteCollaborator,
} from '@repo/renderer';
import { LocalPresenceProvider } from '../../engine/localPresence';
import type { WorkspaceHeadSnapshotV1 } from '../workspaceHead';
import {
  decodeRemotePreview,
  encodeAuthoredPreview,
  encodeCombinedPreview,
  encodeGesture,
  encodeDocumentPreview,
  selectPagePreview,
  isPreviewOverEntryLimit,
  omitDragLiftCarriers,
} from './previewCodec';

type AppliedHead = Pick<
  WorkspaceHeadSnapshotV1,
  'generation' | 'serverSequence' | 'stateHash'
>;
type Transport = (state: CollaborationState | null) => void;
interface LocalWireSnapshot {
  readonly view: CollaborationView;
  acceptRevision?(): void;
}
export interface CollaborationTextCodec {
  capture(
    pageId: string,
    selection: { nodeId: string; from: number; to: number },
  ): CollaborationTextSelection | undefined;
  resolve(
    pageId: string,
    selection: CollaborationTextSelection,
  ): { nodeId: string; from: number; to: number } | undefined;
}
export interface CollaboratorIdentity {
  readonly connectionId: string;
  readonly userId: string;
  readonly name: string;
  readonly color: string;
}
const gestureKey = (connection: string, view: string, gesture: string) =>
  `${connection}/${view}/${gesture}`;


const NO_SHARED_SELECTION: string[] = [];
export class WorkspaceViewPresence extends LocalPresenceProvider {
  private state: CollaborationView | null = null;
  /** The list the last published view was copied from, compared by identity. */
  private selectedSource: readonly string[] | null = null;
  private readonly invalidationListeners = new Set<() => void>();
  private documentPreview: AuthoredDocumentPreview | null = null;
  private scenePreview: AuthoredScenePreview | null = null;
  // Owner: this view. One admitted fallback for the current structural preview;
  // cleared on its publication, page/connection changes and disposal.
  private readonly wirePreviewScope = createCacheScope();
  private readonly reducedScenePreview =
    this.wirePreviewScope.slot<AuthoredScenePreview | null>(null);
  private sharedGesture: GesturePresence | null = null;
  private finishing: CollaborationGesture | undefined;
  private frameSequence = 0;
  private lastWireWasReduced = false;
  private disposed = false;

  readonly viewId: string;
  private readonly owner: WorkspaceCollaboration;
  constructor(viewId: string, owner: WorkspaceCollaboration) {
    super();
    this.viewId = viewId;
    this.owner = owner;
  }

  subscribeLocalEditInvalidation(listener: () => void): () => void {
    if (this.disposed) return () => {};
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  }
  private invalidateLocalEdits(): void {
    for (const listener of [...this.invalidationListeners]) listener();
  }

  override setLocalPresence(
    next: GesturePresence | null,
    authoredSnapshot: GesturePresence | null = next,
  ): void {
    if (this.disposed) return;
    super.setLocalPresence(next);
    this.publishLocalAuthoredEdit(authoredSnapshot);
  }

  publishLocalAuthoredEdit(next: GesturePresence | null): void {
    if (this.disposed || this.sharedGesture === next) return;
    if (
      next === null &&
      this.sharedGesture &&
      this.owner.isAwaitingCommit(this.viewId, this.sharedGesture.gestureId)
    ) {
      this.finishing = this.finishingGesture(this.sharedGesture.gestureId);
    } else if (next && next.gestureId !== this.finishing?.id)
      this.finishing = undefined;
    if (next && this.documentPreview?.previewId !== next.gestureId)
      this.documentPreview = null;
    this.sharedGesture = next;
    this.frameSequence++;
    this.owner.localChanged();
  }

  publishLocalScenePreview(next: AuthoredScenePreview | null): void {
    if (this.disposed || this.scenePreview === next) return;
    if (
      next === null &&
      this.scenePreview &&
      this.owner.isAwaitingCommit(this.viewId, this.scenePreview.previewId)
    ) {
      this.finishing = this.finishingGesture(this.scenePreview.previewId);
    } else if (next && next.previewId !== this.finishing?.id)
      this.finishing = undefined;
    if (next && this.documentPreview?.previewId !== next.previewId)
      this.documentPreview = null;
    this.setScenePreview(next);
    this.frameSequence++;
    this.owner.localChanged();
  }

  publishLocalDocumentPreview(next: AuthoredDocumentPreview | null): void {
    if (this.disposed || this.documentPreview === next) return;
    if (
      next === null &&
      this.documentPreview &&
      this.owner.isAwaitingCommit(this.viewId, this.documentPreview.previewId)
    )
      this.finishing = this.finishingGesture(this.documentPreview.previewId);
    else if (next && next.previewId !== this.finishing?.id)
      this.finishing = undefined;
    this.documentPreview = next;
    if (next) {
      this.setScenePreview(null);
      this.sharedGesture = null;
    }
    this.frameSequence++;
    this.owner.localChanged();
  }

  publishRelativeTextSelection(
    textSelection: CollaborationTextSelection | null,
  ): void {
    if (!this.state || this.disposed) return;
    this.state = { ...this.state, textSelection: textSelection ?? undefined };
    this.owner.localChanged();
  }
  publishLocalTextSelection(
    selection: { nodeId: string; from: number; to: number } | null,
  ): void {
    if (!this.state || this.disposed) return;
    const textSelection = selection
      ? this.owner.captureTextSelection(this.state.pageId, selection)
      : undefined;
    this.state = { ...this.state, textSelection };
    this.owner.localChanged();
  }

  publishLocalViewState(next: LocalViewState): void {
    if (this.disposed) return;
    const previous = this.state;
    if (
      previous &&
      previous.pageId === next.pageId &&
      previous.cursor?.x === next.cursor?.x &&
      previous.cursor?.y === next.cursor?.y &&
      (next.selectedNodeIds === this.selectedSource ||
        (previous.selectedNodeIds.length === next.selectedNodeIds.length &&
          previous.selectedNodeIds.every(
            (id, index) => id === next.selectedNodeIds[index],
          )))
    )
      return;
    if (previous && previous.pageId !== next.pageId) {
      this.invalidateLocalEdits();
      this.sharedGesture = null;
      this.documentPreview = null;
      this.setScenePreview(null);
      this.finishing = undefined;
      super.setLocalPresence(null);
    }
    this.state = {
      viewId: this.viewId,
      pageId: next.pageId,
      cursor: next.cursor,
      // The publisher hands over the same list while the selection stands,
      // so a cursor move over a large selection copies nothing. A selection
      // the protocol cannot carry is shared as none: the whole state would
      // otherwise be refused, taking this view's cursor with it, after being
      // validated id by id on every pointer move.
      selectedNodeIds:
        previous && next.selectedNodeIds === this.selectedSource
          ? previous.selectedNodeIds
          : next.selectedNodeIds.length > MAX_COLLABORATION_SELECTED_NODES
            ? NO_SHARED_SELECTION
            : [...next.selectedNodeIds],
      activity: next.cursor ? 'active' : 'idle',
      ...(previous?.pageId === next.pageId && previous.textSelection
        ? { textSelection: previous.textSelection }
        : {}),
    };
    this.selectedSource = next.selectedNodeIds;
    this.owner.localChanged();
  }

  beginAuthoredCommit(gestureId: string): () => void {
    return this.owner.beginAuthoredCommit({ viewId: this.viewId, gestureId });
  }

  getRemoteCollaborators(pageId: string): readonly RemoteCollaborator[] {
    return this.owner.remoteCollaborators(pageId);
  }
  refreshRemote(): void {
    this.notify();
  }
  localSnapshot(): LocalWireSnapshot | null {
    if (!this.state) return null;
    const association = this.activeAssociation();
    const queued = association
      ? this.owner.queuedGesture(this.viewId, association.gestureId)
      : undefined;
    // Keep the admitted body and revision from capture through cleanup.
    const gesture = queued ?? this.currentGesture();
    const pendingGestures = this.owner
      .pendingPreviews(this.viewId)
      .filter((entry) => entry.gesture.id !== gesture?.id);
    const view = {
      ...this.state,
      ...(gesture ? { gesture } : {}),
      ...(pendingGestures.length ? { pendingGestures } : {}),
    };
    if (queued) return { view };
    return this.wireSnapshot(
      view,
      this.reducedScenePreview.current !== null,
    );
  }
  snapshotWithoutDragLiftCarriers(
    view: CollaborationView,
  ): (LocalWireSnapshot & { preferReduced(): void }) | undefined {
    const source = this.scenePreview;
    if (
      !source ||
      this.documentPreview ||
      this.finishing ||
      this.reducedScenePreview.current
    )
      return;
    const reduced = omitDragLiftCarriers(source);
    if (!reduced) return;
    const gesture = this.currentGesture(reduced);
    if (!gesture) return;
    return {
      ...this.wireSnapshot({ ...view, gesture }, true),
      preferReduced: () => {
        this.reducedScenePreview.current = reduced;
      },
    };
  }
  private wireSnapshot(
    view: CollaborationView,
    reduced: boolean,
  ): LocalWireSnapshot {
    const gesture = view.gesture;
    if (!gesture || this.finishing || reduced === this.lastWireWasReduced)
      return { view };
    // The receiver deduplicates by gesture ID and sequence. A change in the
    // admitted wire body needs a revision even with a stationary pointer.
    const seq = gesture.seq + 1;
    return {
      view: { ...view, gesture: { ...gesture, seq } },
      acceptRevision: () => {
        this.frameSequence = seq;
        this.lastWireWasReduced = reduced;
      },
    };
  }
  activeAssociation(): CollaborationGestureAssociation | null {
    const id =
      this.documentPreview?.previewId ??
      this.sharedGesture?.gestureId ??
      this.scenePreview?.previewId;
    return id && this.state ? { viewId: this.viewId, gestureId: id } : null;
  }
  cancelLocalEdits(): void {
    this.invalidateLocalEdits();
    this.setLocalPresence(null);
    this.publishLocalScenePreview(null);
    this.publishLocalDocumentPreview(null);
  }
  resetConnection(): void {
    this.invalidateLocalEdits();
    this.sharedGesture = null;
    this.documentPreview = null;
    this.setScenePreview(null);
    this.finishing = undefined;
    this.lastWireWasReduced = false;
  }
  retireGesture(id: string): void {
    if (this.finishing?.id === id) {
      this.finishing = undefined;
      this.owner.localChanged();
    }
  }
  private setScenePreview(next: AuthoredScenePreview | null): void {
    this.scenePreview = next;
    this.wirePreviewScope.clear();
  }
  private finishingGesture(
    gestureId: string,
  ): CollaborationGesture | undefined {
    return (
      this.owner.queuedGesture(this.viewId, gestureId) ?? this.currentGesture()
    );
  }
  private currentGesture(
    scene = this.reducedScenePreview.current ?? this.scenePreview,
  ): CollaborationGesture | undefined {
    // Multiple owners can publish reduced same-ID snapshots while releasing.
    // Keep the complete terminal frame frozen until ACK or a new gesture.
    if (this.finishing) return this.finishing;
    if (this.documentPreview) {
      try {
        return encodeDocumentPreview(this.documentPreview, this.frameSequence);
      } catch {
        return undefined;
      }
    }
    // A preview the protocol cannot carry is not shared, exactly as a
    // document preview over the same limit is not.
    try {
      if (
        scene &&
        this.sharedGesture &&
        scene.previewId === this.sharedGesture.gestureId
      )
        return encodeCombinedPreview(
          scene,
          this.sharedGesture,
          this.frameSequence,
        );
      if (scene) return encodeAuthoredPreview(scene, this.frameSequence);
      if (this.sharedGesture)
        return encodeGesture(this.sharedGesture, this.frameSequence);
    } catch (error) {
      if (!isPreviewOverEntryLimit(error)) throw error;
      const reduced =
        scene === this.scenePreview && scene && omitDragLiftCarriers(scene);
      if (!reduced) return undefined;
      const gesture = this.currentGesture(reduced);
      if (gesture) this.reducedScenePreview.current = reduced;
      return gesture;
    }
    return this.finishing;
  }
  dispose(): void {
    if (this.disposed) return;
    this.invalidateLocalEdits();
    this.invalidationListeners.clear();
    this.disposed = true;
    this.clearLocal();
    this.documentPreview = null;
    this.setScenePreview(null);
    this.wirePreviewScope.dispose();
    this.sharedGesture = null;
    this.finishing = undefined;
    this.state = null;
  }
}

/** Owns canonical ephemeral room state; derived previews and terminal markers are lifecycle bounded. */
export class WorkspaceCollaboration {
  private readonly views = new Map<string, WorkspaceViewPresence>();
  private readonly participants = new Map<string, CollaborationParticipant>();
  // Snapshot clocks fence older events; this bounded tombstone index covers out-of-order leaves.
  private readonly participantClocks = new Map<string, number>();
  private readonly pendingCommits = new Map<
    string,
    CollaborationGestureAssociation
  >();
  private readonly queuedPreviews = new Map<
    string,
    { viewId: string; pageId: string; gesture: CollaborationGesture }
  >();
  private readonly commitScopes = new Map<
    object,
    CollaborationGestureAssociation
  >();
  private readonly acceptedCommits = new Map<string, CollaborationReceipt>();
  private finishTransport: ((receipt: CollaborationReceipt) => void) | null =
    null;
  private readonly actionAssociations = new WeakMap<
    object,
    CollaborationGestureAssociation | null
  >();
  private readonly finishSent = new Set<string>();
  private actionAssociation: CollaborationGestureAssociation | null | undefined;
  private readonly receipts = new Map<string, CollaborationReceipt>();
  // Receiver-owned final preview: a sender clear cannot outrun local canonical application.
  private readonly finishingPreviews = new Map<
    string,
    {
      peer: CollaborationParticipant;
      view: CollaborationView;
      gesture: CollaborationGesture;
    }
  >();
  private readonly listeners = new Set<() => void>();
  private readonly caches = createCacheScope();
  // Owner: document session; invalidated on any accepted room/local state change; cleared at disconnect.
  private readonly remoteCache = this.caches.map<
    string,
    readonly RemoteCollaborator[]
  >();
  // Terminal markers are bounded; very old frames are rejected by participant/snapshot clocks too.
  private readonly retired = this.caches.boundedMap<string, true>(2048);
  // Owner: this document session. The state admitted for one local
  // `sequence`; every local change bumps it, disconnect clears the scope.
  private readonly admittedLocal = this.caches.slot<{
    sequence: number;
    state: CollaborationState;
  } | null>(null);
  private snapshot: readonly CollaborationParticipant[] = [];
  private roster: readonly CollaboratorIdentity[] = [];
  private epoch: string | null = null;
  private snapshotClock = -1;
  private selfConnectionId: string | null = null;
  private sequence = 0;
  private transport: Transport | null = null;
  private applied: AppliedHead = {
    generation: null,
    serverSequence: null,
    stateHash: null,
  };
  private disposed = false;
  private lastAdmittedState: CollaborationState | null = null;

  readonly documentId: string;
  private readonly decode: typeof decodeRemotePreview;
  private readonly textCodec: CollaborationTextCodec | undefined;
  constructor(
    documentId: string,
    decode: typeof decodeRemotePreview = decodeRemotePreview,
    textCodec?: CollaborationTextCodec,
  ) {
    this.documentId = documentId;
    this.decode = decode;
    this.textCodec = textCodec;
  }
  getView(viewId = 'main'): WorkspaceViewPresence {
    let view = this.views.get(viewId);
    if (!view) {
      view = new WorkspaceViewPresence(viewId, this);
      this.views.set(viewId, view);
    }
    return view;
  }
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly getSnapshot = (): readonly CollaborationParticipant[] =>
    this.snapshot;
  readonly getRoster = (): readonly CollaboratorIdentity[] => this.roster;
  captureTextSelection(
    pageId: string,
    selection: { nodeId: string; from: number; to: number },
  ): CollaborationTextSelection | undefined {
    try {
      return this.textCodec?.capture(pageId, selection);
    } catch {
      return undefined;
    }
  }
  getLocalState(): CollaborationState {
    const state = this.admitLocalState();
    this.admittedLocal.current = { sequence: this.sequence, state };
    return state;
  }
  /** The state already admitted for the current local sequence, or a fresh
   * admission when none is: reading a view's admitted gesture must not build
   * and admit the whole envelope again, nor accept wire revisions twice. */
  private currentLocalState(): CollaborationState {
    const admitted = this.admittedLocal.current;
    return admitted?.sequence === this.sequence
      ? admitted.state
      : this.getLocalState();
  }
  private admitLocalState(): CollaborationState {
    const snapshots = [...this.views.values()]
      .flatMap((view) => {
        const state = view.localSnapshot();
        return state ? [state] : [];
      })
      .slice(0, 16);
    const views = snapshots.map(({ view }) => view);
    const admit = (
      candidate: readonly CollaborationView[],
    ): CollaborationState | undefined => {
      const parsed = CollaborationStateSchema.safeParse({
        seq: this.sequence,
        views: candidate,
      });
      if (!parsed.success) return undefined;
      this.lastAdmittedState = parsed.data;
      return parsed.data;
    };
    const complete = admit(views);
    if (complete) {
      for (const snapshot of snapshots) snapshot.acceptRevision?.();
      return complete;
    }
    const protectedGesture = (
      viewId: string,
      gesture: CollaborationGesture | undefined,
    ) =>
      gesture && this.queuedPreviews.has(`${viewId}/${gesture.id}`)
        ? gesture
        : undefined;
    // Keep an active drag's movement when its transform carriers put the
    // envelope over a wire limit. Queued frames have already been admitted.
    const reductions = views.map((view) =>
      protectedGesture(view.viewId, view.gesture)
        ? undefined
        : this.views.get(view.viewId)?.snapshotWithoutDragLiftCarriers(view),
    );
    if (reductions.some((result) => result !== undefined)) {
      const reduced = admit(
        views.map((view, index) => reductions[index]?.view ?? view),
      );
      if (reduced) {
        for (const [index, snapshot] of snapshots.entries()) {
          (reductions[index] ?? snapshot).acceptRevision?.();
        }
        for (const [index, result] of reductions.entries()) {
          if (!result) continue;
          const { viewId, pageId, gesture } = views[index]!;
          // Other views, queued bodies and selection can free room mid-gesture.
          // Only a gesture exceeding the budget on its own stays reduced.
          const isolated = CollaborationStateSchema.safeParse({
            seq: 0,
            views: [
              {
                viewId,
                pageId,
                gesture,
                cursor: null,
                selectedNodeIds: [],
                activity: 'idle',
              },
            ],
          });
          if (!isolated.success) result.preferReduced();
        }
        return reduced;
      }
    }
    // Omit a new inadmissible pose, retaining already admitted queued edits.
    const retained = views.map(({ gesture, ...view }) => ({
      ...view,
      ...(protectedGesture(view.viewId, gesture)
        ? { gesture: protectedGesture(view.viewId, gesture) }
        : {}),
    }));
    const retainedState = admit(retained);
    if (retainedState) return retainedState;
    const withoutChrome = (view: CollaborationView): CollaborationView => ({
      ...view,
      cursor: null,
      selectedNodeIds: [],
      activity: 'idle',
      textSelection: undefined,
    });
    const quiet = admit(retained.map(withoutChrome));
    if (quiet) return quiet;
    // Header growth or new views may exhaust even the remaining byte budget.
    // Keep the last bounded envelope's protected bodies until their receipts,
    // instead of emitting a clear. Remove obsolete bodies before reusing it.
    if (this.lastAdmittedState) {
      const previous = this.lastAdmittedState.views
        .filter((view) => this.views.has(view.viewId))
        .map(({ gesture, pendingGestures, ...view }) => ({
          ...withoutChrome(view),
          ...(protectedGesture(view.viewId, gesture)
            ? { gesture: protectedGesture(view.viewId, gesture) }
            : {}),
          ...(pendingGestures
            ? {
                pendingGestures: pendingGestures.filter((entry) =>
                  protectedGesture(view.viewId, entry.gesture),
                ),
              }
            : {}),
        }));
      const preserved = admit(previous);
      if (preserved) return preserved;
      const sameSequence = CollaborationStateSchema.safeParse({
        seq: this.lastAdmittedState.seq,
        views: previous,
      });
      if (sameSequence.success) return sameSequence.data;
    }
    return CollaborationStateSchema.parse({
      seq: this.sequence,
      views: views.map(
        ({ gesture: _gesture, pendingGestures: _pending, ...view }) =>
          withoutChrome(view),
      ),
    });
  }
  attachTransport(
    send: Transport,
    finish?: (receipt: CollaborationReceipt) => void,
  ): () => void {
    this.transport = send;
    this.finishTransport = finish ?? null;
    return () => {
      if (this.transport === send) {
        this.transport = null;
        this.finishTransport = null;
      }
    };
  }
  localChanged(): void {
    if (this.disposed) return;
    this.sequence++;
    try {
      this.transport?.(this.getLocalState());
    } catch {
      /* An unavailable preview must never deny an authored edit. */
    }
  }
  beginAuthoredCommit(
    association: CollaborationGestureAssociation,
  ): () => void {
    const token = {};
    this.commitScopes.set(token, association);
    const view = this.currentLocalState().views.find(
      (view) => view.viewId === association.viewId,
    );
    if (view?.gesture?.id === association.gestureId)
      this.queuedPreviews.set(
        `${association.viewId}/${association.gestureId}`,
        {
          viewId: association.viewId,
          pageId: view.pageId,
          gesture: view.gesture,
        },
      );
    return () => {
      this.commitScopes.delete(token);
      this.finishAccepted();
      if (!this.isAwaitingCommit(association.viewId, association.gestureId)) {
        this.queuedPreviews.delete(
          `${association.viewId}/${association.gestureId}`,
        );
        this.views
          .get(association.viewId)
          ?.retireGesture(association.gestureId);
        this.localChanged();
      }
    };
  }
  pendingPreviews(
    viewId: string,
  ): { pageId: string; gesture: CollaborationGesture }[] {
    return [...this.queuedPreviews.values()]
      .filter((preview) => preview.viewId === viewId)
      .slice(-8)
      .map(({ pageId, gesture }) => ({ pageId, gesture }));
  }
  queuedGesture(
    viewId: string,
    gestureId: string,
  ): CollaborationGesture | undefined {
    return this.queuedPreviews.get(`${viewId}/${gestureId}`)?.gesture;
  }
  currentCommitAssociation(): CollaborationGestureAssociation | null {
    return [...this.commitScopes.values()].at(-1) ?? null;
  }
  enterAuthoredAction(
    association: CollaborationGestureAssociation | null,
    origin?: object,
  ): () => void {
    if (origin) this.actionAssociations.set(origin, association);
    this.actionAssociation = association;
    return () => {
      this.actionAssociation = undefined;
      this.finishAccepted();
    };
  }
  captureQueuedUpdate(
    updateId: string,
    origin?: unknown,
  ): CollaborationGestureAssociation | null {
    return this.associateQueuedUpdate(
      updateId,
      this.resolveQueuedAssociation(origin),
    );
  }
  /** The gesture a local update written now under `origin` finishes. */
  resolveQueuedAssociation(
    origin?: unknown,
  ): CollaborationGestureAssociation | null {
    const registered =
      origin !== null &&
      typeof origin === 'object' &&
      this.actionAssociations.has(origin);
    return registered
      ? (this.actionAssociations.get(origin as object) ?? null)
      : this.actionAssociation === undefined
        ? this.currentCommitAssociation()
        : this.actionAssociation;
  }
  /** Correlate a queued update with an association resolved when it was written. */
  associateQueuedUpdate(
    updateId: string,
    association: CollaborationGestureAssociation | null,
  ): CollaborationGestureAssociation | null {
    if (association) {
      this.pendingCommits.set(updateId, association);
      const view = this.currentLocalState().views.find(
        (view) => view.viewId === association.viewId,
      );
      const gesture = view?.gesture;
      if (
        view &&
        gesture?.id === association.gestureId &&
        !this.queuedPreviews.has(
          `${association.viewId}/${association.gestureId}`,
        )
      )
        this.queuedPreviews.set(
          `${association.viewId}/${association.gestureId}`,
          { viewId: association.viewId, pageId: view.pageId, gesture },
        );
    }
    return association;
  }
  acknowledgeQueuedUpdate(
    receipt: Omit<
      CollaborationReceipt,
      'connectionId' | 'viewId' | 'gestureId'
    >,
  ): void {
    const association = this.pendingCommits.get(receipt.updateId);
    if (!association) return;
    this.acceptedCommits.set(receipt.updateId, {
      ...receipt,
      ...association,
      connectionId: this.selfConnectionId ?? 'pending',
    });
    this.finishAccepted();
  }
  private finishAccepted(): void {
    const last = new Map<string, string>();
    for (const [id, association] of this.pendingCommits)
      last.set(`${association.viewId}/${association.gestureId}`, id);
    for (const [key, id] of last) {
      const receipt = this.acceptedCommits.get(id);
      if (
        !receipt ||
        [...this.commitScopes.values()].some(
          (scope) => `${scope.viewId}/${scope.gestureId}` === key,
        )
      )
        continue;
      if (this.finishTransport && !this.finishSent.has(id)) {
        this.finishTransport(receipt);
        this.finishSent.add(id);
        // This exact durable ACK is already authenticated locally. The finish was
        // queued before the ensuing clear; remote peers still require their own applied head.
        if (receipt.connectionId === this.selfConnectionId)
          this.receipts.set(
            gestureKey(receipt.connectionId, receipt.viewId, receipt.gestureId),
            receipt,
          );
      }
    }
    if (this.retireApplied()) this.changed();
  }
  isAwaitingCommit(viewId: string, gestureId: string): boolean {
    return [
      ...this.pendingCommits.values(),
      ...this.commitScopes.values(),
    ].some((value) => value.viewId === viewId && value.gestureId === gestureId);
  }
  queuedAssociation(
    updateId: string,
  ): CollaborationGestureAssociation | undefined {
    return this.pendingCommits.get(updateId);
  }
  receive(input: CollaborationServerFrame): void {
    if (this.disposed) return;
    const frame = CollaborationServerFrameSchema.parse(input);
    if (frame.documentId !== this.documentId)
      throw new Error('COLLABORATION_DOCUMENT_MISMATCH');
    if (this.epoch !== frame.epoch) {
      if (frame.event !== 'snapshot') return;
      this.participants.clear();
      this.participantClocks.clear();
      this.receipts.clear();
      this.finishingPreviews.clear();
      this.caches.clear();
      this.epoch = frame.epoch;
      this.snapshotClock = -1;
    }
    if (frame.event === 'snapshot') {
      if (frame.clock < this.snapshotClock) return;
      this.snapshotClock = frame.clock;
      if (frame.selfConnectionId)
        this.selfConnectionId = frame.selfConnectionId;
      const newer = new Map(
        [...this.participantClocks].filter(([, clock]) => clock > frame.clock),
      );
      const preserved = new Map(
        [...this.participants].filter(([id]) => newer.has(id)),
      );
      this.participants.clear();
      this.participantClocks.clear();
      for (const peer of frame.participants) {
        if (newer.has(peer.connectionId)) continue;
        this.participants.set(peer.connectionId, peer);
        this.participantClocks.set(peer.connectionId, frame.clock);
        this.rememberFinishing(peer);
      }
      for (const [id, clock] of newer) {
        this.participantClocks.set(id, clock);
        const peer = preserved.get(id);
        if (peer) this.participants.set(id, peer);
      }
    } else if (frame.event === 'receipt') {
      this.receipts.set(
        gestureKey(
          frame.receipt.connectionId,
          frame.receipt.viewId,
          frame.receipt.gestureId,
        ),
        frame.receipt,
      );
      const peer = this.participants.get(frame.receipt.connectionId);
      if (peer) this.rememberFinishing(peer);
    } else {
      const id =
        frame.event === 'upsert'
          ? frame.participant.connectionId
          : frame.connectionId;
      if (
        frame.clock <= this.snapshotClock ||
        frame.clock <= (this.participantClocks.get(id) ?? -1)
      )
        return;
      this.participantClocks.set(id, frame.clock);
      if (frame.event === 'leave') {
        this.participants.delete(id);
        for (const [key, preview] of this.finishingPreviews)
          if (preview.peer.connectionId === id)
            this.finishingPreviews.delete(key);
      } else {
        this.participants.set(id, frame.participant);
        this.rememberFinishing(frame.participant);
      }
    }
    for (const [key, preview] of this.finishingPreviews)
      if (!this.participants.has(preview.peer.connectionId))
        this.finishingPreviews.delete(key);
    this.retireApplied();
    this.changed();
  }
  publishApplied(head: AppliedHead): void {
    const moved =
      this.applied.generation !== head.generation ||
      this.applied.serverSequence !== head.serverSequence ||
      this.applied.stateHash !== head.stateHash;
    this.applied = head;
    if (this.retireApplied() || (moved && this.participants.size > 0))
      this.changed();
  }
  private rememberFinishing(peer: CollaborationParticipant): void {
    for (const view of peer.state.views) {
      for (const entry of [
        { pageId: view.pageId, gesture: view.gesture },
        ...(view.pendingGestures ?? []),
      ]) {
        const gesture = entry.gesture;
        if (!gesture) continue;
        const key = gestureKey(peer.connectionId, view.viewId, gesture.id);
        const receipt = gesture.finishing;
        if (
          receipt &&
          receipt.connectionId === peer.connectionId &&
          receipt.viewId === view.viewId &&
          receipt.gestureId === gesture.id
        )
          this.receipts.set(key, receipt);
        if (this.receipts.has(key) && !this.retired.has(key)) {
          const previous = this.finishingPreviews.get(key);
          let retained = gesture;
          if (previous && gesture.seq < previous.gesture.seq)
            retained = previous.gesture;
          else if (previous?.gesture.pageScenes) {
            if (!gesture.pageScenes) retained = previous.gesture;
            else {
              const pages = new Map(
                previous.gesture.pageScenes.map((page) => [page.pageId, page]),
              );
              for (const page of gesture.pageScenes)
                pages.set(page.pageId, page);
              const merged = { ...gesture, pageScenes: [...pages.values()] };
              const admitted = CollaborationGestureSchema.safeParse(merged);
              const bounded =
                admitted.success &&
                CollaborationStateSchema.safeParse({
                  seq: peer.state.seq,
                  views: [
                    {
                      viewId: view.viewId,
                      pageId: entry.pageId,
                      cursor: null,
                      selectedNodeIds: [],
                      activity: 'idle',
                      gesture: admitted.data,
                    },
                  ],
                }).success;
              retained =
                bounded && admitted.success ? admitted.data : previous.gesture;
            }
          }
          this.finishingPreviews.set(key, {
            peer,
            view: { ...view, pageId: entry.pageId },
            gesture: retained,
          });
        }
      }
    }
  }
  private retireApplied(): boolean {
    let changed = false;
    for (const [key, receipt] of this.receipts) {
      if (
        this.applied.generation !== receipt.generation ||
        this.applied.serverSequence === null ||
        this.applied.serverSequence < receipt.serverSeq
      )
        continue;
      if (
        this.applied.serverSequence === receipt.serverSeq &&
        this.applied.stateHash !== receipt.stateHash
      )
        continue;
      this.retired.set(key, true);
      this.receipts.delete(key);
      this.finishingPreviews.delete(key);
      changed = true;
      if (receipt.connectionId === this.selfConnectionId) {
        for (const [id, association] of this.pendingCommits)
          if (
            association.viewId === receipt.viewId &&
            association.gestureId === receipt.gestureId
          ) {
            this.pendingCommits.delete(id);
            this.acceptedCommits.delete(id);
            this.finishSent.delete(id);
          }
        this.queuedPreviews.delete(`${receipt.viewId}/${receipt.gestureId}`);
        this.views.get(receipt.viewId)?.retireGesture(receipt.gestureId);
        this.localChanged();
      }
    }
    return changed;
  }
  remoteCollaborators(pageId: string): readonly RemoteCollaborator[] {
    const cached = this.remoteCache.get(pageId);
    if (cached) return cached;
    const result: RemoteCollaborator[] = [];
    for (const peer of this.participants.values()) {
      if (peer.connectionId === this.selfConnectionId) continue;
      for (const source of peer.state.views) {
        const expanded = [
          { view: source, pending: false },
          ...(source.pendingGestures ?? []).map((entry) => ({
            view: {
              ...source,
              pageId: entry.pageId,
              gesture: entry.gesture,
              cursor: null,
              selectedNodeIds: [],
              textSelection: undefined,
            },
            pending: true,
          })),
        ];
        for (const { view, pending } of expanded) {
          const samePage = view.pageId === pageId;
          const gesture =
            view.gesture &&
            !this.retired.has(
              gestureKey(peer.connectionId, view.viewId, view.gesture.id),
            )
              ? view.gesture
              : undefined;
          const selected = gesture
            ? selectPagePreview(gesture, view.pageId, pageId)
            : undefined;
          if (!samePage && !selected) continue;
          const projected = selected ? this.decode(selected, pageId) : {};
          let textSelection:
            | { nodeId: string; from: number; to: number }
            | undefined;
          try {
            textSelection =
              samePage && view.textSelection
                ? this.textCodec?.resolve(pageId, view.textSelection)
                : undefined;
          } catch {
            /* Invalid remote endpoints do not interrupt document sync. */
          }
          result.push({
            ...(textSelection ? { textSelection } : {}),
            id: `${peer.connectionId}/${view.viewId}${pending ? `/pending/${view.gesture?.id}` : ''}`,
            connectionId: peer.connectionId,
            viewId: view.viewId,
            userId: peer.userId,
            pageId,
            name: peer.state.profile?.displayName ?? peer.userId,
            color: parseInt(
              `${peer.state.profile?.color.slice(1) ?? '7c83ff'}ff`,
              16,
            ),
            cursor: samePage ? view.cursor : null,
            selectedNodeIds: samePage ? view.selectedNodeIds : [],
            ...(selected
              ? { previewRevision: JSON.stringify([selected.id, selected.seq]) }
              : {}),
            ...projected,
          });
        }
      }
    }
    const retained: RemoteCollaborator[] = [];
    for (const [key, { peer, view, gesture }] of this.finishingPreviews) {
      if (peer.connectionId === this.selfConnectionId || this.retired.has(key))
        continue;
      const selected = selectPagePreview(gesture, view.pageId, pageId);
      if (!selected) continue;
      if (
        result.some(
          (current) =>
            current.connectionId === peer.connectionId &&
            current.viewId === view.viewId &&
            (current.gesture?.gestureId === gesture.id ||
              current.scenePreview?.previewId === gesture.id),
        )
      )
        continue;
      retained.push({
        id: `${peer.connectionId}/${view.viewId}/finishing/${gesture.id}`,
        connectionId: peer.connectionId,
        viewId: view.viewId,
        userId: peer.userId,
        pageId,
        name: peer.state.profile?.displayName ?? peer.userId,
        color: parseInt(
          `${peer.state.profile?.color.slice(1) ?? '7c83ff'}ff`,
          16,
        ),
        cursor: null,
        selectedNodeIds: [],
        previewRevision: JSON.stringify([selected.id, selected.seq]),
        ...this.decode(selected, pageId),
      });
    }
    // New live edits win overlapping nodes; older finishing edits still cover unrelated nodes.
    retained.sort((left, right) => left.id.localeCompare(right.id));
    result.sort(
      (left, right) =>
        Number(right.id.includes('/pending/')) -
          Number(left.id.includes('/pending/')) ||
        left.id.localeCompare(right.id),
    );
    result.unshift(...retained);
    this.remoteCache.set(pageId, result);
    return result;
  }
  cancelLocalEdits(): void {
    for (const view of this.views.values()) view.cancelLocalEdits();
  }
  connectionLost(): void {
    this.lastAdmittedState = null;
    this.participants.clear();
    this.participantClocks.clear();
    this.receipts.clear();
    this.finishingPreviews.clear();
    this.caches.clear();
    this.pendingCommits.clear();
    this.queuedPreviews.clear();
    this.acceptedCommits.clear();
    this.finishSent.clear();
    for (const view of this.views.values()) view.resetConnection();
    this.epoch = null;
    this.snapshotClock = -1;
    this.selfConnectionId = null;
    this.changed();
  }
  private changed(): void {
    this.remoteCache.clear();
    this.snapshot = [...this.participants.values()];
    const roster = this.snapshot
      .filter((peer) => peer.connectionId !== this.selfConnectionId)
      .map((peer) => ({
        connectionId: peer.connectionId,
        userId: peer.userId,
        name: peer.state.profile?.displayName ?? peer.userId,
        color: peer.state.profile?.color ?? '#7c83ff',
      }))
      .sort((a, b) => a.connectionId.localeCompare(b.connectionId));
    if (
      roster.length !== this.roster.length ||
      roster.some((peer, i) => {
        const previous = this.roster[i];
        return (
          !previous ||
          Object.keys(peer).some(
            (key) =>
              peer[key as keyof CollaboratorIdentity] !==
              previous[key as keyof CollaboratorIdentity],
          )
        );
      })
    )
      this.roster = roster;
    // Retain recent leave tombstones only; snapshotClock rejects every older room event.
    if (this.participantClocks.size > 4096) {
      for (const [id, clock] of this.participantClocks)
        if (!this.participants.has(id) && clock <= this.snapshotClock)
          this.participantClocks.delete(id);
    }
    if (this.receipts.size > 2048) {
      for (const key of this.receipts.keys()) {
        if (this.receipts.size <= 2048) break;
        this.receipts.delete(key);
        this.finishingPreviews.delete(key);
      }
    }
    for (const view of this.views.values()) view.refreshRemote();
    for (const listener of [...this.listeners]) listener();
  }
  dispose(): void {
    if (this.disposed) return;
    try {
      this.transport?.(null);
    } finally {
      this.transport = null;
      this.finishTransport = null;
    }
    this.disposed = true;
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    this.pendingCommits.clear();
    this.commitScopes.clear();
    this.acceptedCommits.clear();
    this.connectionLost();
    this.listeners.clear();
    this.caches.dispose();
  }
}

export const createWorkspaceCollaboration = (documentId: string) =>
  new WorkspaceCollaboration(documentId);
