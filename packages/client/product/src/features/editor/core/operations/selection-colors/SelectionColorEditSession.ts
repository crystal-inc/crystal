import {
  readTextRangeFills,
  resolvePinnedTextRange,
  textFragmentToPmJson,
  textSchema,
  type ValueSource,
} from '@repo/engine/nodes';
import {
  resolveSceneTarget,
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

interface SelectionColorEditOptions {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly entry: SelectionColor;
  readonly localScene?: LocalSceneView | null;
  /** This view's own last committed value of a slot, still editable from. */
  readonly written?: (
    occurrence: SelectionColorOccurrence,
  ) => SelectionColorSlotValue | undefined;
  /** Each slot's value once this edit is committed. */
  readonly onCommitted?: (
    writes: readonly {
      readonly occurrence: SelectionColorOccurrence;
      readonly value: SelectionColorSlotValue;
    }[],
  ) => void;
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

/** A slot value a row may edit from: what it showed, or this view's own write. */
export interface SelectionColorSlotValue {
  readonly paint: Paint;
  readonly opacity: number;
}

/**
 * The slot an occurrence names, refused unless it still holds the value the
 * row showed (or this view's own last write there): an edit or binding from a
 * row computed before a peer recolored the slot must not overwrite it.
 */
function readSelectionColorSlot(
  scope: { doc: WorkspaceDoc; pageId: string; graph: SceneGraphLike },
  entry: SelectionColor,
  occurrence: SelectionColorOccurrence,
  written: SelectionColorSlotValue | undefined,
) {
  const current = resolveSceneTarget({
    pageId: scope.pageId,
    graph: scope.graph,
    components: scope.doc.componentIndex,
    target: occurrence.target,
  });
  if (!current)
    throw new Error('A selection color layer is no longer available');
  const holds = (item: { paint: Paint; opacity: number }) =>
    [entry, written].some(
      (value) =>
        value !== undefined &&
        equalPaint(item.paint, value.paint) &&
        item.opacity === value.opacity,
    );
  if (occurrence.kind === 'text') {
    const fragment = current.node.components.text?.doc;
    if (!fragment)
      throw new Error('The selection color text layer was removed');
    const reference = textRangeReferenceForTarget(current) ?? fragment;
    if (
      occurrence.range.anchor !== undefined &&
      !resolvePinnedTextRange(reference, occurrence.range)
    )
      throw new Error('The selection color text range was removed');
    if (
      occurrence.range.anchor === undefined &&
      textSchema.nodeFromJSON(textFragmentToPmJson(fragment)).textContent !==
        occurrence.textContentAtCapture
    )
      throw new Error('The selection color text content changed');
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
      throw new Error('The selection color text paint slot has changed');
    return { current, item };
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
    throw new Error('The selection color paint slot has changed');
  return { current, item };
}

/**
 * One view's own last committed value per slot. A row still showing the value
 * from before that commit may edit or bind from it; a peer's write may not be.
 */
export function createSelectionColorWrites() {
  const values = new Map<string, SelectionColorSlotValue>();
  return {
    written: (occurrence: SelectionColorOccurrence) =>
      values.get(selectionColorOccurrenceKey(occurrence)),
    onCommitted: (
      writes: readonly {
        readonly occurrence: SelectionColorOccurrence;
        readonly value: SelectionColorSlotValue;
      }[],
    ) => {
      for (const { occurrence, value } of writes)
        values.set(selectionColorOccurrenceKey(occurrence), value);
    },
  };
}

/** One pinned set of paint slots: merging color rows never widens an open edit. */
export class SelectionColorEditSession {
  private readonly previewScene: OwnedLocalScene | undefined;
  private projectedIds = new Set<string>();
  private next: { paint: Paint; opacity: number } | null = null;
  private writes: readonly {
    occurrence: SelectionColorOccurrence;
    value: SelectionColorSlotValue;
  }[] = [];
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
    const { doc, pageId, entry, written } = this.options;
    for (const occurrence of entry.occurrences) {
      const { current, item } = readSelectionColorSlot(
        { doc, pageId, graph: this.graph() },
        entry,
        occurrence,
        written?.(occurrence),
      );
      const memberPaint = paintForOccurrence(paint, entry, occurrence);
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
        if (item.opacity !== opacity)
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
              opacity,
            ),
          );
        continue;
      }
      const changes = { paint: memberPaint, opacity };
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
        item.opacity !== opacity &&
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
    this.writes = entry.occurrences.map((occurrence) => ({
      occurrence,
      value: { paint: paintForOccurrence(paint, entry, occurrence), opacity },
    }));
    return intents;
  }

  preview(paint: Paint, opacity: number): void {
    if (this.finished) return;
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
      const intents = this.intents(paint, opacity);
      await runWorkspaceAction(
        this.options.doc,
        'Change selection colors',
        (mutation) => {
          applyEditIntents(this.options.doc, mutation, {
            pageId: this.options.pageId,
            intents,
          });
        },
      );
      this.options.onCommitted?.(this.writes);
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
  readonly written?: SelectionColorEditOptions['written'];
}): Promise<void> {
  await runWorkspaceAction(
    options.doc,
    options.path ? 'Bind selection colors' : 'Detach selection colors',
    (mutation) => {
      const page = options.doc.getPage(options.pageId);
      if (!page)
        throw new Error('The selection colors page is no longer available');
      // Every slot is checked before the first binding is written.
      const slots = options.entry.occurrences.map(
        (occurrence) =>
          readSelectionColorSlot(
            { doc: options.doc, pageId: options.pageId, graph: page.sceneGraph },
            options.entry,
            occurrence,
            options.written?.(occurrence),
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
            (bindingTarget.kind !== 'fill' && bindingTarget.kind !== 'stroke') ||
            paint.type === 'solid' ||
            paint.type === 'image' ||
            paint.type === 'program' ||
            !paint.stops.some((stop) => stop.id === stopId)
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
    },
  );
}
