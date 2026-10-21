import * as Y from 'yjs';
import {
  runLocalMutationRollback,
  SYS_NAME,
  SYS_INDEX,
  SYS_PARENT_ID,
} from '@repo/engine/scene';
import { bindWorkspaceRoots } from '../doc/workspaceRoots';
import { GROUP_COLOR } from '../doc/WorkspacePageGroups';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';
import type { LocalOrigin } from '@repo/engine/scene';
import { NetworkUpdateBuffer } from './NetworkUpdateBuffer';
import type { OutboundUpdateBroadcaster } from './types';
import type { AtomicRedoScope } from '../undo/Undo';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

/**
 * Per-action state for one open atomic action. Created when `doc.atomic`
 * opens a top-level context; lives only until commit or rollback. The class
 * orchestrates the existing `Undo` class and outbound network buffer.
 *
 * Lifecycle:
 *
 *   open()      stopCapturing + addTrackedOrigin + record baseline +
 *               subscribe to stack-item-added for label stamping +
 *               preserve prior redo + activate the network buffer
 *   commit()    stamp label on any unlabeled items above baseline +
 *               unsubscribe handler + removeTrackedOrigin + flush network
 *   rollback()  undo() loop until baseline (network capture stays active) +
 *               restore prior redo + discard network +
 *               unsubscribe handler + removeTrackedOrigin
 *
 * Label stamping: writes made via `sceneGraph.*` methods use the
 * WorkspaceDoc as their Yjs transaction origin (not our localOrigin), so
 * the Undo class's built-in stack-item-added listener cannot attach the
 * atomic label from the origin. We subscribe to the same event and stamp
 * the label ourselves on any item that the built-in listener left unlabeled.
 * This is safe because the built-in listener runs first (registered earlier
 * in the Undo constructor); by the time our handler fires, the item's meta
 * reflects whatever the built-in listener wrote (or nothing, if the origin
 * had no label).
 */
export class AtomicContext {
  private readonly debugId = devTraceId('atomic-context');
  readonly label: string;
  readonly localOrigin: LocalOrigin;
  baselineUndoStackLen = 0;
  private readonly doc: WorkspaceDoc;
  private readonly networkBuffer: NetworkUpdateBuffer;
  private redoScope: AtomicRedoScope | null = null;
  private unsubscribeStackItem: (() => void) | null = null;
  private readonly createdRegistryItems = new Map<
    Y.Item,
    ReadonlySet<Y.Item>
  >();
  private readonly remoteDependencies = new Map<Y.Item, ReadonlySet<Y.Item>>();
  private readonly metadataCleanup: Array<() => void> = [];
  private readonly metadataJournal = new Map<
    Y.Map<unknown>,
    Map<
      string,
      {
        present: boolean;
        value: unknown;
        item: Y.Item | null | undefined;
        deleted: boolean;
        parent: Y.Map<Y.Map<unknown>>;
        id: string;
      }
    >
  >();
  private releaseGeometryOrigin: (() => void) | null = null;
  private readonly beforeRollback: (() => void) | null;

  constructor(
    label: string,
    doc: WorkspaceDoc,
    broadcaster: OutboundUpdateBroadcaster | null = null,
    origin: LocalOrigin = { kind: 'local', label, host: doc },
    beforeRollback: (() => void) | null = null,
  ) {
    this.label = label;
    this.doc = doc;
    this.localOrigin = origin;
    this.networkBuffer = new NetworkUpdateBuffer(doc.ydoc, broadcaster, doc);
    this.beforeRollback = beforeRollback;
    devTrace('atomic-context.created', () => ({
      contextId: this.debugId,
      label,
      doc: devTraceObjectId(doc, 'doc'),
      originKind: origin.kind,
    }));
  }

  open(): void {
    devTrace('atomic-context.open.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Track each state mutation so we can unwind cleanly on partial failure.
    // Without this, a throw from any step past addTrackedOrigin would leave
    // doc.undo with our LocalOrigin still tracked + the listener still
    // attached, breaking subsequent atomic actions.
    let trackedOriginAdded = false;
    let listenerAttached = false;
    let networkOpened = false;
    try {
      this.releaseGeometryOrigin = this.doc.registerAuthoredGeometryOrigin(
        this.localOrigin,
      );
      const roots = bindWorkspaceRoots(this.doc.ydoc);
      const observeRegistryOwnership = (transaction: Y.Transaction) => {
        if (transaction.local) {
          if (
            transaction.origin !== this.doc &&
            transaction.origin !== this.localOrigin
          )
            return;
          const changed: ReadonlyMap<
            unknown,
            ReadonlySet<string | null>
          > = transaction.changed;
          for (const registry of [roots.pages, roots.pageGroups]) {
            for (const key of changed.get(registry) ?? []) {
              if (key === null) continue;
              const item = registry.get(key)?._item;
              if (
                item &&
                item.id.client === this.doc.ydoc.clientID &&
                item.id.clock >=
                  (transaction.beforeState.get(item.id.client) ?? 0)
              )
                this.createdRegistryItems.set(
                  item,
                  new Set([item, ...registry.get(key)!._map.values()]),
                );
            }
          }
          return;
        }
        // A rejected local deletion is compensated below; it must not erase
        // the scaffold needed to restore remote content. Actual remote deletion
        // of the supporting item (or its structural ancestor) removes support.
        for (const support of this.remoteDependencies.keys()) {
          let item: Y.Item | null = support;
          while (item) {
            if (Y.isDeleted(transaction.deleteSet, item.id)) {
              this.remoteDependencies.delete(support);
              break;
            }
            item =
              item.parent instanceof Y.AbstractType ? item.parent._item : null;
          }
        }
        const isRemoteSurvivor = (item: Y.Item | null | undefined) =>
          item !== null &&
          item !== undefined &&
          !item.deleted &&
          item.id.client !== this.doc.ydoc.clientID;
        for (const [type, keys] of transaction.changed) {
          const supports: Y.Item[] = [];
          for (const key of keys) {
            const item = key === null ? undefined : type._map.get(key);
            if (item && isRemoteSurvivor(item)) supports.push(item);
          }
          if (keys.has(null)) {
            for (
              let sequence = type._start;
              sequence;
              sequence = sequence.right
            )
              if (isRemoteSurvivor(sequence)) supports.push(sequence);
          }
          if (!supports.length) continue;
          let item = type._item;
          const ancestors: Y.Item[] = [];
          while (item) {
            ancestors.push(item);
            const scaffold = this.createdRegistryItems.get(item);
            if (scaffold) {
              const dependencies = new Set([...ancestors, ...scaffold]);
              for (const support of supports)
                this.remoteDependencies.set(support, dependencies);
            }
            item =
              item.parent instanceof Y.AbstractType ? item.parent._item : null;
          }
        }
      };
      this.doc.ydoc.on('afterTransaction', observeRegistryOwnership);
      this.metadataCleanup.push(() =>
        this.doc.ydoc.off('afterTransaction', observeRegistryOwnership),
      );
      this.observeMetadata();
      this.doc.undo.stopCapturing();
      this.redoScope = this.doc.undo.beginAtomicRedoScope(
        this.label,
        this.localOrigin,
      );
      this.doc.undo.addTrackedOrigin(this.localOrigin);
      trackedOriginAdded = true;
      this.baselineUndoStackLen = this.doc.undo.undoStackLength;
      // Subscribe to label any undo stack items created during this window.
      // The built-in Undo listener runs first; we fill in the label only when
      // the item was left unlabeled (i.e. the write used the WorkspaceDoc
      // origin rather than a LocalOrigin with a label).
      this.unsubscribeStackItem = this.doc.undo.on(
        'stack-item-added',
        (event) => {
          if (!event.stackItem.meta.has('label')) {
            event.stackItem.meta.set('label', this.label);
          }
          if (!event.stackItem.meta.has('origin')) {
            event.stackItem.meta.set('origin', this.localOrigin);
          }
        },
      );
      listenerAttached = true;
      this.networkBuffer.open();
      networkOpened = true;
      devTrace('atomic-context.open.end', () => ({
        contextId: this.debugId,
        label: this.label,
        baselineUndoStackLen: this.baselineUndoStackLen,
      }));
    } catch (e) {
      devTrace('atomic-context.open.failed', () => ({
        contextId: this.debugId,
        label: this.label,
        error: e,
      }));
      this.releaseGeometryOrigin?.();
      this.releaseGeometryOrigin = null;
      this.releaseMetadata();
      // Unwind in reverse order of mutation.
      if (networkOpened) this.networkBuffer.discard();
      if (listenerAttached && this.unsubscribeStackItem) {
        this.unsubscribeStackItem();
        this.unsubscribeStackItem = null;
      }
      if (trackedOriginAdded)
        this.doc.undo.removeTrackedOrigin(this.localOrigin);
      if (this.redoScope) {
        this.doc.undo.rollbackAtomicRedoScope(this.redoScope);
        this.redoScope = null;
      }
      throw e;
    }
  }

  commit(): void {
    devTrace('atomic-context.commit.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Every cleanup step must run even if an earlier one throws, otherwise
    // the context leaves the doc with our origin still in trackedOrigins or
    // the listener still attached — poisoning subsequent atomic actions.
    // We collect errors and rethrow the first at the end.
    let firstError: unknown;
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        firstError ??= e;
      }
    };
    step(() => this.releaseGeometryOrigin?.());
    this.releaseGeometryOrigin = null;
    step(() => this.releaseListener());
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Boundary AFTER the atomic too, not just before. Y.UndoManager
    // merges writes within `captureTimeout` (500ms) regardless of origin
    // — without this, a typing burst that lands right after a labelled
    // atomic would coalesce into the same stack item as the atomic, so
    // cmd+z would revert "Enter editing + first few characters" together.
    // The pre-open `stopCapturing` (in `open()`) handles the inverse
    // direction (no merge of prior writes INTO this atomic).
    step(() => this.doc.undo.stopCapturing());
    if (firstError) throw firstError;
    if (this.redoScope) {
      this.doc.undo.commitAtomicRedoScope(this.redoScope);
      this.redoScope = null;
    }
    // Flush only after every reversible local commit step has succeeded.
    // Until this point attachAtomic can still run rollback(), restore any
    // action sidecars, and discard both forward and inverse Yjs updates
    // without leaking a partial action to collaborators.
    this.networkBuffer.commit();
    this.releaseMetadata();
    devTrace('atomic-context.commit.end', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
  }

  rollback(reconcileUntrackedMetadata?: () => void): void {
    runLocalMutationRollback(this.doc.ydoc, () =>
      this.rollbackWithin(reconcileUntrackedMetadata),
    );
  }

  private rollbackWithin(reconcileUntrackedMetadata?: () => void): void {
    devTrace('atomic-context.rollback.begin', () => ({
      contextId: this.debugId,
      label: this.label,
      baselineUndoStackLen: this.baselineUndoStackLen,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
    // Network capture stays active during undo() so inverse Yjs updates are
    // captured alongside the originals, then discarded together. Same
    // collect-errors pattern as commit() — every cleanup step runs even on
    // partial failure.
    const errors: unknown[] = [];
    const step = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        errors.push(e);
      }
    };
    if (this.beforeRollback) step(this.beforeRollback);
    // The document Undo owns registry structure and node edits together. One
    // compensation pass preserves their causal order; a second registry Undo
    // would replay those same entries again and erase remote scaffolds.
    step(() => {
      const manager = this.doc.undo.manager;
      const previousDeleteFilter = manager.deleteFilter;
      manager.deleteFilter = (item) =>
        previousDeleteFilter(item) &&
        ![...this.remoteDependencies.values()].some((dependencies) =>
          dependencies.has(item),
        );
      try {
        while (this.doc.undo.undoStackLength > this.baselineUndoStackLen) {
          this.doc.undo.undoImmediately();
        }
      } finally {
        manager.deleteFilter = previousDeleteFilter;
      }
    });
    // Reconcile exact metadata baselines for surviving scaffolds after tracked
    // writes are back at the baseline, before buffered updates are discarded.
    // `step` guarantees cleanup continues if a reconciler fails.
    step(() => this.restoreMetadata());
    if (reconcileUntrackedMetadata) step(reconcileUntrackedMetadata);
    step(() => {
      if (!this.redoScope) return;
      this.doc.undo.rollbackAtomicRedoScope(this.redoScope);
      this.redoScope = null;
    });
    step(() => this.networkBuffer.discard());
    step(() => this.releaseMetadata());
    step(() => this.releaseGeometryOrigin?.());
    this.releaseGeometryOrigin = null;
    step(() => this.releaseListener());
    step(() => this.doc.undo.removeTrackedOrigin(this.localOrigin));
    // Mirror `commit()`'s post-step boundary: the undo-loop above pops the
    // atomic's items off the stack but leaves `Y.UndoManager.lastChange`
    // pointing at the rolled-back writes. Without this, a tracked write
    // landing within `captureTimeout` (500ms) of the rollback would
    // coalesce into the OLD top-of-stack item (the user's pre-atomic
    // action), garbling history. `stopCapturing()` resets `lastChange = 0`
    // so the next write opens its own stack item.
    step(() => this.doc.undo.stopCapturing());
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Atomic rollback cleanup failed');
    }
    devTrace('atomic-context.rollback.end', () => ({
      contextId: this.debugId,
      label: this.label,
      undoStackLength: this.doc.undo.undoStackLength,
    }));
  }

  private observeMetadata(): void {
    const roots = bindWorkspaceRoots(this.doc.ydoc);
    const observed = new WeakSet<Y.Map<unknown>>();
    for (const parent of [roots.pages, roots.pageGroups]) {
      const observeMap = (map: Y.Map<unknown>, id: string) => {
        if (observed.has(map)) return;
        observed.add(map);
        const observer = (
          event: Y.YMapEvent<unknown>,
          transaction: Y.Transaction,
        ) => {
          if (!transaction.local) {
            // A subsequent local write must undo back to this remote winner,
            // rather than to the value that preceded the whole async action.
            for (const key of event.changes.keys.keys()) {
              this.metadataJournal.get(map)?.delete(key);
              // A tombstoned remote scalar only needs its scaffold while the
              // journal can restore it. This remote change cancels that path;
              // the live winner is tracked by observeRegistryOwnership below.
              for (const support of this.remoteDependencies.keys())
                if (
                  support.deleted &&
                  support.parent === map &&
                  support.parentSub === key
                )
                  this.remoteDependencies.delete(support);
            }
            return;
          }
          if (
            transaction.origin !== this.doc &&
            transaction.origin !== this.localOrigin
          )
            return;
          for (const [key, change] of event.changes.keys) {
            if (
              ![SYS_NAME, SYS_INDEX, SYS_PARENT_ID, GROUP_COLOR].includes(key)
            )
              continue;
            let entries = this.metadataJournal.get(map);
            if (!entries) {
              entries = new Map();
              this.metadataJournal.set(map, entries);
            }
            const item = map._map.get(key);
            const previous = entries.get(key);
            entries.set(key, {
              present: previous?.present ?? change.action !== 'add',
              value: previous ? previous.value : change.oldValue,
              item,
              deleted: item?.deleted ?? true,
              parent,
              id,
            });
          }
        };
        // Deep observers on pages corrupt nested SceneGraph event paths.
        map.observe(observer);
        this.metadataCleanup.push(() => map.unobserve(observer));
      };
      parent.forEach(observeMap);
      const observeNewMaps = (event: Y.YMapEvent<Y.Map<unknown>>) => {
        for (const key of event.keysChanged) {
          const map = parent.get(key);
          if (map) observeMap(map, key);
        }
      };
      parent.observe(observeNewMaps);
      this.metadataCleanup.push(() => parent.unobserve(observeNewMaps));
    }
  }

  private restoreMetadata(): void {
    // Stop recording the compensation, but retain the journal through every
    // potentially failing commit step so attachAtomic can still roll back.
    for (const dispose of this.metadataCleanup.splice(0)) dispose();
    this.doc.ydoc.transact(() => {
      const restoredItem = (original: Y.Item | null | undefined) => {
        let item = original;
        while (item?.redone) item = Y.getItem(this.doc.ydoc.store, item.redone);
        return item;
      };
      for (const [map, entries] of this.metadataJournal) {
        for (const [key, previous] of entries) {
          const live = previous.parent.get(previous.id);
          if (!live || (live !== map && live._item !== restoredItem(map._item)))
            continue;
          const item = live._map.get(key);
          // Registry creation and a later scalar rename now share the document
          // Undo. If remote content pins that newly created scaffold, Undo can
          // remove its current authored scalar without redoing the initial
          // scalar (both belong to this same action). Restore only that exact
          // compensated cell's known baseline; remote winners still differ by
          // identity or have retired the metadata journal entry above.
          const scaffold = map._item;
          const preservedScaffold =
            scaffold !== null &&
            this.createdRegistryItems.has(scaffold) &&
            [...this.remoteDependencies.values()].some((dependencies) =>
              dependencies.has(scaffold),
            );
          const compensatedDeletion =
            preservedScaffold &&
            previous.present &&
            !previous.deleted &&
            item?.deleted === true;
          // Identity, not value equality: a remote write of the same scalar
          // belongs to its remote author and must survive this rollback.
          if (
            item !== restoredItem(previous.item) ||
            ((item?.deleted ?? true) !== previous.deleted &&
              !compensatedDeletion)
          )
            continue;
          if (previous.present) live.set(key, previous.value);
          else live.delete(key);
        }
      }
    }, this.localOrigin);
  }

  private releaseMetadata(): void {
    for (const dispose of this.metadataCleanup.splice(0)) dispose();
    this.metadataJournal.clear();
    this.createdRegistryItems.clear();
    this.remoteDependencies.clear();
  }

  private releaseListener(): void {
    if (this.unsubscribeStackItem) {
      this.unsubscribeStackItem();
      this.unsubscribeStackItem = null;
    }
  }
}
