import {
  readTextRangeFills,
  resolvePinnedTextRange,
  textFragmentToPmJson,
  textSchema,
  type ValueSource,
} from '@repo/engine/nodes';
import {
  resolveSceneTarget,
  type SceneChangeFact,
  type SceneChangeSource,
  type SceneGraphLike,
  textRangeReferenceForTarget,
  type LocalSceneView,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import {
  EditIntentRejectedError,
  planEditIntents,
  createSetPropertyIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/tokens';
import { projectPlannedEditIntents } from '@repo/renderer';
import {
  applyEditIntents,
  setPropertySource,
  type WorkspaceDoc,
  AtomicError,
} from '@repo/workspace';
import { equalPaint, type Paint } from '@repo/paint';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import {
  selectionColorOccurrenceKey,
  type SelectionColor,
  type SelectionColorOccurrence,
} from './collectSelectionColors';
import { selectionColorStopId } from './selectionColorStopId';
import { rebasePaint } from './rebasePaint';

interface SelectionColorEditOptions {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly entry: SelectionColor;
  readonly localScene?: LocalSceneView | null;
  /** This view's own last writes, which a row may still edit from. */
  readonly writes?: SelectionColorWriteRecord;
}

/** Equivalent gradient rows retain each occurrence's own stop identities. */
function paintForOccurrence(
  paint: Paint,
  entry: SelectionColor,
  occurrence: SelectionColorOccurrence,
): Paint {
  if (
    paint.type === 'solid' ||
    paint.type === 'image' ||
    paint.type === 'program' ||
    entry.paint.type === 'solid'
  )
    return paint;
  return {
    ...paint,
    stops: paint.stops.map((stop) => {
      const id = selectionColorStopId(entry, occurrence, stop.id);
      return id === stop.id ? stop : { ...stop, id };
    }),
  };
}

/** A row's slot no longer holds what the row showed: nothing was written. */
class SelectionColorRefusal extends Error {}

/** The refusal itself when the queued write refused, not the action's wrapper. */
function unwrapRefusal(error: unknown): unknown {
  return error instanceof AtomicError &&
    error.cause instanceof SelectionColorRefusal
    ? error.cause
    : error;
}

/** A slot value a row may edit from: what it showed, or this view's own write. */
export interface SelectionColorSlotValue {
  readonly paint: Paint;
  readonly opacity: number;
}

/**
 * The slot an occurrence names, refused unless it still holds the value the
 * row showed (or this view's own last write there, or any value of the same
 * kind when only this document's own edits reached the colours since the row
 * was read): an edit or binding from a row computed before a peer recolored
 * the slot must not overwrite it.
 */
function readSelectionColorSlot(
  scope: { doc: WorkspaceDoc; pageId: string; graph: SceneGraphLike },
  entry: SelectionColor,
  occurrence: SelectionColorOccurrence,
  /** `null`: locate the slot without checking what it holds. */
  accepted: SelectionColorWriteRecord | undefined | null,
) {
  const current = resolveSceneTarget({
    pageId: scope.pageId,
    graph: scope.graph,
    components: scope.doc.componentIndex,
    target: occurrence.target,
  });
  if (!current)
    throw new SelectionColorRefusal(
      'A selection color layer is no longer available',
    );
  const written = accepted === null ? undefined : accepted?.written(occurrence);
  const shows = (item: { paint: Paint; opacity: number }) =>
    [entry, written].some(
      (value) =>
        value !== undefined &&
        equalPaint(item.paint, value.paint) &&
        item.opacity === value.opacity,
    );
  // Only this document's own edits reached the colours since the row was
  // read: the slot's value of the same kind is ours, so the row edits it.
  const ownSince =
    accepted !== null && accepted?.onlyLocalSince(entry) === true;
  const holds = (item: { paint: Paint; opacity: number }) =>
    accepted === null ||
    shows(item) ||
    (ownSince && item.paint.type === entry.paint.type);
  /** The row is stale against the slot's value: edit only what the row changes. */
  const retargeted = (item: { paint: Paint; opacity: number }) =>
    accepted !== null && !shows(item);
  if (occurrence.kind === 'text') {
    const fragment = current.node.components.text?.doc;
    if (!fragment)
      throw new SelectionColorRefusal(
        'The selection color text layer was removed',
      );
    const reference = textRangeReferenceForTarget(current) ?? fragment;
    if (
      occurrence.range.anchor !== undefined &&
      !resolvePinnedTextRange(reference, occurrence.range)
    )
      throw new SelectionColorRefusal(
        'The selection color text range was removed',
      );
    if (
      occurrence.range.anchor === undefined &&
      textSchema.nodeFromJSON(textFragmentToPmJson(fragment)).textContent !==
        occurrence.textContentAtCapture
    )
      throw new SelectionColorRefusal(
        'The selection color text content changed',
      );
    const items = readTextRangeFills(
      fragment,
      current.node.components.fills?.fills ?? [],
      occurrence.range,
      reference,
    );
    const index =
      items?.findIndex((item) => item.referenceId === occurrence.itemId) ?? -1;
    const item = index >= 0 ? items?.[index] : items?.[occurrence.itemIndex];
    if (
      !item ||
      !holds(item) ||
      (index < 0 &&
        (item.referenceId !== undefined ||
          items?.length !== occurrence.collectionLength))
    )
      throw new SelectionColorRefusal(
        'The selection color text paint slot has changed',
      );
    return { current, item, retargeted: retargeted(item) };
  }
  const items =
    occurrence.collection === 'fills'
      ? current.node.components.fills?.fills
      : current.node.components.strokes?.strokes;
  const index =
    items?.findIndex((item) => item.referenceId === occurrence.itemId) ?? -1;
  const item = index >= 0 ? items?.[index] : items?.[occurrence.itemIndex];
  if (
    !item ||
    !holds(item) ||
    (index < 0 &&
      (item.referenceId !== undefined ||
        items?.length !== occurrence.collectionLength))
  )
    throw new SelectionColorRefusal(
      'The selection color paint slot has changed',
    );
  return { current, item, retargeted: retargeted(item) };
}

export interface SelectionColorWrite {
  readonly occurrence: SelectionColorOccurrence;
  readonly value: SelectionColorSlotValue;
}

/** What a row edit or binding consults and feeds: see `createSelectionColorWrites`. */
export interface SelectionColorWriteRecord {
  written(
    occurrence: SelectionColorOccurrence,
  ): SelectionColorSlotValue | undefined;
  record(writes: readonly SelectionColorWrite[]): void;
  /** No write but this document's own reached the colours since `entry` was read. */
  onlyLocalSince(entry: SelectionColor): boolean;
}

/**
 * The user's own edits on this client and their undo. Derived local writes are
 * not: a resolved value rewritten after a peer's token change is the peer's.
 */
const OWN_SOURCES: ReadonlySet<SceneChangeSource['kind']> = new Set([
  'local-authored',
  'local-undo',
]);

/** Components whose writes cannot change what a selection colour slot holds. */
const COLORLESS_COMPONENTS: ReadonlySet<string> = new Set([
  'transform',
  'cornerRadius',
  'cornerSmoothing',
  'children',
  'layoutChild',
  'constraints',
  'layoutGrids',
  'points',
  'endpoints',
  'path',
  'radialShape',
  'exportSettings',
  'behavior',
  'effects',
]);

/**
 * Whether a write can change a colour slot's value or what it reads: anything
 * but a component known to hold no colour (an instance override, a variant
 * switch or a theme override all can).
 */
function touchesColors(fact: SceneChangeFact): boolean {
  switch (fact.kind) {
    case 'node':
      return true;
    case 'collection':
      return fact.collection !== 'effects';
    case 'field':
      return !COLORLESS_COMPONENTS.has(fact.component);
    case 'textBody':
      return fact.replaced || fact.formats.includes('fills');
    default:
      return false;
  }
}

const ownerNodeId = (occurrence: SelectionColorOccurrence) =>
  occurrence.target.kind === 'node'
    ? occurrence.target.nodeId
    : occurrence.target.instanceId;

/**
 * One view's own last applied value per slot on one page. A row still showing
 * the value from before that write may edit or bind from it. Values carry no
 * write identity, so a slot's entry is forgotten at the next write that
 * reaches its layer — a peer writing the same value back is not taken for
 * this view's own write.
 *
 * It also counts the colour writes this document did NOT make itself (a peer,
 * an agent, a component change on another page, or anything missed while
 * unsubscribed). A row read when that count stood where it stands now has seen
 * only this document's own edits since, so it may edit from the slot's current
 * value: the user recoloring a layer in another panel before the walk
 * republishes is not a conflict.
 */
export function createSelectionColorWrites(scope: {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
}): SelectionColorWriteRecord & {
  /**
   * A walk starts reading the selection's colours; the returned call marks
   * the rows it produced as read at that point.
   */
  observe(): (colors: readonly SelectionColor[]) => void;
  /** Listen again after `dispose`, keeping rows read before it when nothing landed meanwhile. */
  revive(): void;
  dispose(): void;
} {
  const values = new Map<
    string,
    { readonly nodeId: string; readonly value: SelectionColorSlotValue }
  >();
  /** Rows by the foreign-write count when their walk started. */
  const readAt = new WeakMap<SelectionColor, number>();
  let foreign = 0;
  let unsubscribe: (() => void) | undefined;
  let disposed = false;
  const forget = (nodeIds: ReadonlySet<string>) => {
    for (const [key, { nodeId }] of values)
      if (nodeIds.has(nodeId)) values.delete(key);
  };
  /** What the document stood at when the record stopped listening. */
  let leftAt: { readonly graph: number; readonly index: number } | undefined;
  const standing = () => ({
    graph: scope.doc.getPage(scope.pageId)?.sceneGraph.getVersion() ?? -1,
    index: scope.doc.componentRegistry.getRevision(),
  });
  const subscribe = () => {
    if (unsubscribe) return;
    // Whatever landed while nothing listened is unknown; a pause nothing
    // landed in (a StrictMode remount) loses nothing.
    const now = standing();
    if (leftAt?.graph !== now.graph || leftAt.index !== now.index) {
      foreign += 1;
      values.clear();
    }
    const stopGraph = scope.doc.getPage(scope.pageId)?.sceneGraph.subscribeAll(
      (_dirty, { facts, source }) => {
        const touched = new Set(
          facts.flatMap((fact) => (touchesColors(fact) ? [fact.nodeId] : [])),
        );
        if (touched.size === 0) return;
        forget(touched);
        if (!OWN_SOURCES.has(source.kind)) foreign += 1;
      },
      { causal: true },
    );
    // Component sources on other pages carry no source; count them as foreign.
    const stopIndex = scope.doc.componentRegistry.subscribeComponentIndex(
      (change) => {
        if (change.pageId !== scope.pageId) foreign += 1;
      },
    );
    unsubscribe = () => {
      stopGraph?.();
      stopIndex();
      leftAt = standing();
    };
  };
  return {
    written: (occurrence) =>
      values.get(selectionColorOccurrenceKey(occurrence))?.value,
    onlyLocalSince: (entry) =>
      unsubscribe !== undefined && readAt.get(entry) === foreign,
    observe() {
      disposed = false;
      subscribe();
      const at = foreign;
      return (colors) => {
        for (const color of colors) readAt.set(color, at);
      };
    },
    record(writes) {
      if (disposed) return;
      // Facts of the write being recorded were delivered before it resolved.
      subscribe();
      for (const { occurrence, value } of writes)
        values.set(selectionColorOccurrenceKey(occurrence), {
          nodeId: ownerNodeId(occurrence),
          value,
        });
    },
    revive() {
      if (!disposed) return;
      disposed = false;
      subscribe();
    },
    dispose() {
      disposed = true;
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}

/** Each slot's value as it now stands, for the write record. */
function appliedValues(
  scope: { doc: WorkspaceDoc; pageId: string; graph: SceneGraphLike },
  entry: SelectionColor,
): SelectionColorWrite[] {
  return entry.occurrences.flatMap((occurrence) => {
    try {
      const { item } = readSelectionColorSlot(scope, entry, occurrence, null);
      return [
        { occurrence, value: { paint: item.paint, opacity: item.opacity } },
      ];
    } catch {
      return [];
    }
  });
}

/** One pinned set of paint slots: merging color rows never widens an open edit. */
export class SelectionColorEditSession {
  private readonly previewScene: OwnedLocalScene | undefined;
  private projectedIds = new Set<string>();
  private next: { paint: Paint; opacity: number } | null = null;
  private finished = false;
  private readonly options: SelectionColorEditOptions;

  constructor(options: SelectionColorEditOptions) {
    this.options = options;
    this.previewScene = options.localScene?.forOwner(
      Symbol('selection-colors'),
    );
  }

  private graph() {
    const page = this.options.doc.getPage(this.options.pageId);
    if (!page)
      throw new Error('The selection colors page is no longer available');
    return page.sceneGraph;
  }

  private intents(paint: Paint, opacity: number): EditIntent[] {
    const intents: EditIntent[] = [];
    const { doc, pageId, entry, writes } = this.options;
    for (const occurrence of entry.occurrences) {
      const { current, item, retargeted } = readSelectionColorSlot(
        { doc, pageId, graph: this.graph() },
        entry,
        occurrence,
        writes,
      );
      // A slot this document recolored since the row was read keeps what the
      // gesture does not change: only its changes land on the current paint.
      const edited = paintForOccurrence(paint, entry, occurrence);
      const memberPaint = retargeted
        ? rebasePaint(
            paintForOccurrence(entry.paint, entry, occurrence),
            edited,
            item.paint,
          )
        : edited;
      const memberOpacity =
        retargeted && opacity === entry.opacity ? item.opacity : opacity;
      if (occurrence.kind === 'text') {
        if (!equalPaint(item.paint, memberPaint))
          intents.push(
            createSetPropertyIntent(
              occurrence.target,
              {
                kind: 'collection-item-field',
                component: 'fills',
                itemId: occurrence.itemId,
                field: 'paint',
                range: occurrence.range,
              },
              memberPaint,
            ),
          );
        if (item.opacity !== memberOpacity)
          intents.push(
            createSetPropertyIntent(
              occurrence.target,
              {
                kind: 'collection-item-field',
                component: 'fills',
                itemId: occurrence.itemId,
                field: 'opacity',
                range: occurrence.range,
              },
              memberOpacity,
            ),
          );
        continue;
      }
      const changes = { paint: memberPaint, opacity: memberOpacity };
      if (
        !equalPaint(item.paint, memberPaint) &&
        current.node.components.valueSources?.sources[
          bindingTargetKey(occurrence.paintBinding)
        ] !== undefined
      ) {
        intents.push({
          kind: 'clear-binding',
          target: occurrence.target,
          binding: occurrence.paintBinding,
        });
      }
      if (
        item.opacity !== memberOpacity &&
        current.node.components.valueSources?.sources[
          bindingTargetKey(occurrence.opacityBinding)
        ] !== undefined
      ) {
        intents.push({
          kind: 'clear-binding',
          target: occurrence.target,
          binding: occurrence.opacityBinding,
        });
      }
      intents.push({
        kind: 'update-collection-item',
        target: occurrence.target,
        collection: occurrence.collection,
        itemId: occurrence.itemId,
        itemIndex: occurrence.itemIndex,
        changes,
      });
    }
    return intents;
  }

  /**
   * A refused preview ends the gesture: it is reported once, and later ticks
   * and the release do nothing.
   */
  preview(paint: Paint, opacity: number): void {
    if (this.finished) return;
    try {
      this.project(paint, opacity);
    } catch (error) {
      this.cancel();
      throw error;
    }
  }

  private project(paint: Paint, opacity: number): void {
    const intents = this.intents(paint, opacity);
    const result = planEditIntents(
      {
        pageId: this.options.pageId,
        graph: this.graph(),
        components: this.options.doc.componentIndex,
      },
      intents,
    );
    if (!result.ok)
      throw new EditIntentRejectedError(result.intent, result.decision);
    const patches = new Map(projectPlannedEditIntents(result.plans));
    this.previewScene?.batch(() => {
      for (const nodeId of this.projectedIds)
        this.previewScene!.releaseOverride(nodeId);
      for (const [nodeId, patch] of patches)
        this.previewScene!.overrideNode(nodeId, patch);
    });
    this.projectedIds = new Set(patches.keys());
    this.next = { paint, opacity };
  }

  async commit(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    try {
      if (!this.next) return;
      const { paint, opacity } = this.next;
      const { doc, pageId, entry } = this.options;
      // Refuse early, then again once queued work ahead of this has landed.
      this.intents(paint, opacity);
      const applied = await runWorkspaceAction(
        doc,
        'Change selection colors',
        (mutation) => {
          applyEditIntents(doc, mutation, {
            pageId,
            intents: this.intents(paint, opacity),
          });
          return appliedValues({ doc, pageId, graph: this.graph() }, entry);
        },
      ).catch((error: unknown) => {
        throw unwrapRefusal(error);
      });
      this.options.writes?.record(applied);
    } finally {
      this.release();
    }
  }

  cancel(): void {
    if (this.finished) return;
    this.finished = true;
    this.release();
  }

  private release(): void {
    this.previewScene?.clear();
  }
}

/** Replace or detach one source across the row in one workspace action. */
export async function bindSelectionColor(options: {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly entry: SelectionColor;
  readonly path: string | null;
  readonly stopId?: string;
  readonly source?: ValueSource;
  readonly writes?: SelectionColorWriteRecord;
}): Promise<void> {
  const applied = await runWorkspaceAction(
    options.doc,
    options.path ? 'Bind selection colors' : 'Detach selection colors',
    (mutation) => {
      const page = options.doc.getPage(options.pageId);
      if (!page)
        throw new Error('The selection colors page is no longer available');
      const scope = {
        doc: options.doc,
        pageId: options.pageId,
        graph: page.sceneGraph,
      };
      // Every slot is checked before the first binding is written.
      const slots = options.entry.occurrences.map(
        (occurrence) =>
          readSelectionColorSlot(
            scope,
            options.entry,
            occurrence,
            options.writes,
          ).item,
      );
      for (const [index, occurrence] of options.entry.occurrences.entries()) {
        let bindingTarget: BindingTarget = occurrence.paintBinding;
        if (options.stopId !== undefined) {
          const stopId = selectionColorStopId(
            options.entry,
            occurrence,
            options.stopId,
          );
          const paint = slots[index]!.paint;
          if (
            (bindingTarget.kind !== 'fill' &&
              bindingTarget.kind !== 'stroke') ||
            paint.type === 'solid' ||
            paint.type === 'image' ||
            paint.type === 'program' ||
            // A legacy gradient whose stops carry no ids keeps the old rule.
            (paint.stops.every((stop) => typeof stop.id === 'string') &&
              !paint.stops.some((stop) => stop.id === stopId))
          )
            throw new Error('The sampled gradient stop is no longer available');
          bindingTarget = { ...bindingTarget, stopId };
        }
        const result = setPropertySource(
          options.doc,
          mutation,
          {
            pageId: options.pageId,
            sceneTarget: occurrence.target,
            bindingTarget,
            authoredSource: options.path
              ? (options.source?.source ?? `{${options.path}}`)
              : null,
            ...(options.source?.modifier
              ? { modifier: options.source.modifier }
              : {}),
          },
          TOKEN_GEOMETRY_PROPAGATION,
        );
        if (!result.ok && result.error.code !== 'no-op')
          throw new Error(result.error.message);
      }
      return appliedValues(scope, options.entry);
    },
  ).catch((error: unknown) => {
    throw unwrapRefusal(error);
  });
  options.writes?.record(applied);
}
