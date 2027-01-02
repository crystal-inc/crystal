import {
  readStillInstances,
  resolveInstanceTreeResult,
  type ComponentSourceScene,
  type LocalScene,
  type ResolveInstanceTreeResult,
  type SceneGraph,
} from '@repo/engine/scene';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { InstanceSwapTarget } from './componentWireResolution';
import type { BlendMode } from '@repo/paint';
import { devTrace } from '@repo/shared';
import {
  HEADER_OFFSETS,
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  REMOVE_SIZE,
  POSITION_RECORD_SIZE,
  POSITION_OFFSETS,
  CORE_OFFSETS,
  CORE_FLAGS,
  KINDS_V2,
  OPS,
  DELTA_MAGIC_BYTES,
  DELTA_V2_VERSION,
  SECTION_BITS,
} from '../generated/deltaLayoutV2';
import { sectionsOf, type NodeSections } from './collectNodeSections';
import { variantRef } from './nodeWireIdentity';
import { resolveInstanceWireDependency } from './nodeWireIdentity';
import { cornerRadiusToWireTuple } from './geometryWire';
import type { DeltaWireRegistry } from './deltaWireRegistry';
import { setWireF32 } from './wireF32';
import type { InstanceOverrideResolutionContext } from './instanceOverrideWire';
import {
  createInstanceRecordBatch,
  type InstanceRecordBatch,
} from './nestedRecordReach';
import { encodeNodeSections, measureNodeSections } from './encodeNodeSections';
import {
  projectWireAutoLayout,
  type WireAutoLayoutProjection,
} from './projectWireAutoLayout';
import {
  createActiveInstanceTextLayoutProjection,
  createInstanceTextLayoutProjection,
} from '../../systems/sceneGeometry/instanceTextLayoutProjection';
import type { TextLayoutMetricsProvider } from '../../text-metrics/types';

/** REORDER body header: parent u32 + child count u32. */
const REORDER_BODY_HEADER_SIZE = 8;
/** Each REORDER child list entry is one interned u32. */
const REORDER_CHILD_ID_SIZE = 4;
/** FILLS body header: node u32, before its fills section. */
const FILLS_BODY_HEADER_SIZE = 4;
/** The sections of an instance's record that hold the fills of a layer. */
const REPEATED_PAINT = SECTION_BITS.fills | SECTION_BITS.text;

export type RecordV2 =
  | {
      op: typeof OPS.POSITION;
      node: BaseNode;
      parentId: null;
      sourcePageId?: undefined;
    }
  | {
      op: typeof OPS.UPSERT;
      node: BaseNode;
      parentId: string | null;
      /** Page that owns this node and therefore scopes raw component refs. */
      sourcePageId?: string;
      /** Hierarchy of that page, for a node the active scene does not hold. */
      sourceScene?: ComponentSourceScene;
    }
  /**
   * The fills of a node the mirror holds otherwise as it reads now, on every
   * span of a text. Only fills without an image or a program: those are
   * recorded as the node's resources with its whole record.
   */
  | { op: typeof OPS.FILLS; node: BaseNode }
  | { op: typeof OPS.REMOVE; removeId: number }
  | { op: typeof OPS.REORDER; parent: number; childIds: readonly number[] };

interface RecordPlan {
  record: RecordV2;
  bodyLen: number;
  sections?: NodeSections;
}

function fillsSection(node: BaseNode): NodeSections {
  return {
    mask: SECTION_BITS.fills,
    fills: node.components.fills?.fills ?? [],
  };
}

/**
 * State + policy the encoder threads into its CORE / section writers: the wire
 * registry (id space + intern helpers), the committed graph (for instance
 * variant resolution), and the CORE blend-byte mapping (owned by the shell,
 * passed in to avoid an import cycle).
 */
export interface EncodeContext {
  registry: DeltaWireRegistry;
  graph: SceneGraph;
  coreBlendMode: (kind: number, blendMode: BlendMode) => number;
  instanceResolution?: InstanceOverrideResolutionContext;
  /** Merged committed + preview scene used by wire-only layout projection. */
  effectiveScene?: Pick<
    LocalScene,
    'getEffectiveNode' | 'getEffectiveParentId' | 'getEffectiveChildEntries'
  >;
  /**
   * Told which instances' occurrence text this batch could not admit (see
   * `InstanceTextLayoutProjection.deferredInstanceIds`), once per batch that
   * deferred any, and which texts it measured instead. The owner re-encodes
   * the instances in a later batch.
   */
  onDeferredInstanceText?: (
    instanceIds: ReadonlySet<string>,
    chargedKeys: ReadonlySet<string>,
  ) => void;
  /** `undefined` supports legacy callers; `null` disables measurement for this host. */
  textLayoutMetrics?: TextLayoutMetricsProvider | null;
  /** Cold detached scenes opt into the same bounded whole-scene text policy. */
  maxInstanceTextMeasurementBytes?: number;
  /** A staged landing's root goes out invisible until it is revealed. */
  wireHidden?: (nodeId: string) => boolean;
  /**
   * Whether a node outside the batch may be re-sent because the batch's solve
   * placed it differently: the owner's staging and streaming say what the
   * mirror may hold now. Absent: every emitted node may.
   */
  admitsReflow?: (nodeId: string) => boolean;
  /** Append any definitions selected by this instance's wire sections.
   * `refused`: it is inside a definition and could not be read. */
  foreignSwaps?: (
    node: BaseNode,
    targets: readonly InstanceSwapTarget[] | undefined,
    records: RecordV2[],
    refused: boolean,
  ) => void;
  /** Observe the exact references the encoded UPSERT leaves in the mirror. */
  recordVariantUsers?: (
    id: string,
    variant: number,
    sections: NodeSections,
  ) => void;
}

/**
 * Write the fixed CORE block (`UPSERT_CORE_SIZE` bytes). Pads/_reserved stay
 * zero (fresh buffer).
 * `parentId` is the EFFECTIVE parent the record was visited under, never
 * `node.parentId` (a LocalScene-reparented real node keeps its committed
 * parent on the node object).
 */
function writeCore(
  view: DataView,
  off: number,
  node: BaseNode,
  parentId: string | null,
  sections: NodeSections,
  ctx: EncodeContext,
  sourcePageId?: string,
): number {
  const { registry, graph, coreBlendMode } = ctx;
  // C.7: instance kind override. An instance is
  // a `frame`-typed node carrying the `instance` component; on the wire it is
  // its OWN kind (11), so the Rust mirror snapshots its variant subtree to an
  // offscreen surface instead of painting the bare frame body. `variantId`
  // rides in the CORE `_reserved` u32 (interned like any node id; 0 when the
  // variant isn't in the serializable scene: the reader paints nothing).
  const instance = node.components.instance;
  const kind = instance !== undefined ? KINDS_V2.instance : KINDS_V2[node.type];
  const t = node.components.transform;
  const a =
    sections.instanceOverrides?.rootAppearance ?? node.components.appearance;

  view.setUint32(off + CORE_OFFSETS.id, registry.intern(node.id), true);
  view.setUint32(
    off + CORE_OFFSETS.parent,
    parentId !== null ? registry.intern(parentId) : 0, // root / null parent → reserved 0
    true,
  );
  view.setUint8(off + CORE_OFFSETS.kind, kind);
  let variant = 0;
  if (instance !== undefined) {
    const blocked = ctx.instanceResolution?.blockedInstanceIds?.has(node.id);
    const dependency =
      ctx.instanceResolution && !blocked
        ? resolveInstanceWireDependency(
            sourcePageId ?? ctx.instanceResolution.pageId,
            ctx.instanceResolution.components,
            node,
          )
        : undefined;
    variant =
      ctx.instanceResolution === undefined
        ? variantRef(graph, registry, instance.variantId)
        : dependency === undefined
          ? 0
          : variantRef(dependency.source.scene, registry, instance.variantId);
    view.setUint32(off + CORE_OFFSETS._reserved, variant, true);
  }

  let flags = 0;
  if (a.visible && !ctx.wireHidden?.(node.id)) flags |= CORE_FLAGS.VISIBLE;
  if (node.components.children?.clipContent) flags |= CORE_FLAGS.CLIP_CONTENT;
  if (t.flipHorizontal) flags |= CORE_FLAGS.FLIP_HORIZONTAL;
  // render-core paints the set's editor-only wrapper in z-order with content.
  if (hasComponent(node, 'componentSet')) flags |= CORE_FLAGS.COMPONENT_SET;
  if (hasComponent(node, 'componentVariant'))
    flags |= CORE_FLAGS.COMPONENT_VARIANT;
  view.setUint8(off + CORE_OFFSETS.flags, flags);

  view.setUint8(off + CORE_OFFSETS.blendMode, coreBlendMode(kind, a.blendMode));
  setWireF32(view, off + CORE_OFFSETS.x, t.x, true);
  setWireF32(view, off + CORE_OFFSETS.y, t.y, true);
  setWireF32(view, off + CORE_OFFSETS.w, t.width, true);
  setWireF32(view, off + CORE_OFFSETS.h, t.height, true);
  setWireF32(view, off + CORE_OFFSETS.rotation, t.rotation, true);
  // `skew` is optional on the component and absent means "no shear", so the
  // wire carries the 0 the Rust twin would otherwise have to invent.
  setWireF32(view, off + CORE_OFFSETS.skew, t.skew ?? 0, true);
  setWireF32(view, off + CORE_OFFSETS.opacity, a.opacity, true);

  const corner = cornerRadiusToWireTuple(node.components.cornerRadius);
  setWireF32(view, off + CORE_OFFSETS.cornerRadius, corner[0], true);
  setWireF32(view, off + CORE_OFFSETS.cornerRadius + 4, corner[1], true);
  setWireF32(view, off + CORE_OFFSETS.cornerRadius + 8, corner[2], true);
  setWireF32(view, off + CORE_OFFSETS.cornerRadius + 12, corner[3], true);
  setWireF32(
    view,
    off + CORE_OFFSETS.cornerSmoothing,
    node.components.cornerSmoothing?.cornerSmoothing ?? 0,
    true,
  );
  view.setUint16(off + CORE_OFFSETS.sectionMask, sections.mask, true);
  return variant;
}

/**
 * The nodes the solve reached beyond the batch whose box differs from the one
 * the mirror holds. Only nodes already on the wire under the same parent: a
 * pure geometry correction that leaves the mirror's structure untouched.
 */
function appendReflowedRecords(
  records: RecordV2[],
  projection: WireAutoLayoutProjection<SceneGraph>,
  ctx: EncodeContext,
): void {
  const recorded = new Set<string>();
  for (const record of records) {
    if (record.op === OPS.UPSERT || record.op === OPS.POSITION)
      recorded.add(record.node.id);
  }
  for (const [id, node] of projection.nodes) {
    if (recorded.has(id)) continue;
    const entered = projection.entered.get(id)!;
    const mirrored =
      ctx.registry.projectedTransform(id) ?? entered.components.transform;
    const t = node.components.transform;
    if (
      t.x === mirrored.x &&
      t.y === mirrored.y &&
      t.width === mirrored.width &&
      t.height === mirrored.height
    )
      continue;
    // `entered` already carries the effective parent.
    const parentId = entered.parentId;
    if (
      !ctx.registry.isEmitted(id) ||
      (ctx.registry.parentOf.get(id) ?? null) !== parentId ||
      ctx.admitsReflow?.(id) === false
    )
      continue;
    // The authored node, as every record carries: `entered` may already hold
    // an instance's resolved box, which would hide the projected one.
    const authored =
      ctx.effectiveScene?.getEffectiveNode(id) ?? ctx.graph.getNode(id);
    if (!authored) continue;
    records.push({ op: OPS.UPSERT, node: { ...authored, parentId }, parentId });
  }
}

/** What the mirror holds for the instances nested in this batch's components. */
function instanceRecordBatch(
  ctx: EncodeContext,
  projection: WireAutoLayoutProjection<SceneGraph> | undefined,
): InstanceRecordBatch {
  const resolution = ctx.instanceResolution;
  let skipped: Map<string, boolean> | undefined;
  return createInstanceRecordBatch({
    skipsRecords(node, pageId) {
      if (
        !node.components.instance ||
        !resolution ||
        pageId === resolution.pageId
      )
        return false;
      let skip = skipped?.get(node.id);
      if (skip === undefined) {
        skip = showsComponentAsItIs(node, { ...resolution, pageId });
        (skipped ??= new Map()).set(node.id, skip);
      }
      return skip;
    },
    sentTransform: (id) =>
      projection?.nodes.get(id)?.components.transform ??
      ctx.registry.projectedTransform(id),
    resolve(nested, component) {
      if (resolution === undefined) return { status: 'unavailable' };
      if (component.pageId === resolution.pageId && projection !== undefined)
        return projection.sentOccurrence(nested.id);
      const source = resolution.components.resolveComponentSet(component);
      if (source === undefined) return { status: 'unavailable' };
      return readDefinition(
        nested.id,
        () =>
          resolveInstanceTreeResult({
            pageId: component.pageId,
            graph: source.scene,
            components: resolution.components,
            instanceId: nested.id,
            memo: resolution.memo,
          }),
        () => NO_RECORDS,
      );
    },
  });
}

/**
 * Whether an instance nested in another page's component shows its own
 * component as it is, so it has no records to send. Resolving every level of a
 * chain of such instances to find that out would cost the chain squared.
 */
function showsComponentAsItIs(
  { components: { instance, instanceOverrides, transform } }: BaseNode,
  resolution: InstanceOverrideResolutionContext | undefined,
): boolean {
  if (
    instance === undefined ||
    resolution === undefined ||
    (instanceOverrides?.properties.length ?? 0) > 0
  )
    return false;
  const source = resolution.components.resolveComponentSet({
    pageId: resolution.pageId,
    nodeId: instance.componentSetId,
  });
  const box =
    source &&
    resolution.components.getVariant({
      pageId: source.address.pageId,
      componentSetId: source.address.nodeId,
      variantId: instance.variantId,
    })?.components.transform;
  return box?.width === transform.width && box.height === transform.height;
}
const NO_RECORDS: ResolveInstanceTreeResult = { status: 'unavailable' };

/**
 * What `read` makes of an instance inside another page's component, or `none`
 * where it fails. The fault is that page's to report: a page that only holds
 * the definition is drawn, and the instance goes out without records.
 */
function readDefinition<T>(nodeId: string, read: () => T, none: () => T): T {
  try {
    return read();
  } catch (error) {
    devTrace('delta-serializer.definition-refused', () => ({
      nodeId,
      reason: String(error),
    }));
    return none();
  }
}

/** Write the 12 B header at offset 0. Little-endian. */
function writeHeaderV2(view: DataView, count: number, flags: number): void {
  DELTA_MAGIC_BYTES.forEach((byte, i) =>
    view.setUint8(HEADER_OFFSETS.magic + i, byte),
  );
  view.setUint16(HEADER_OFFSETS.version, DELTA_V2_VERSION, true);
  view.setUint32(HEADER_OFFSETS.count, count, true);
  view.setUint16(HEADER_OFFSETS.flags, flags, true);
}

/**
 * Two-pass encode: measure every record's body, then exact-size write. Both
 * passes read each program usage's knobs from one resolution, so the size a
 * record was measured at is the size it is written at.
 *
 * A Flex solve can give a node outside `records` a box other than the one the
 * mirror holds (a changed Fill allocation moving what it holds). Such a node
 * is appended to `records` as an UPSERT, so callers bookkeeping the emitted
 * records see it.
 */
export function encodeRecords(
  records: RecordV2[],
  headerFlags: number,
  ctx: EncodeContext,
): ArrayBuffer {
  return ctx.registry.withProgramResolutions(() =>
    readStillInstances(ctx.instanceResolution?.memo?.memo, () =>
      encodeMeasuredRecords(records, headerFlags, ctx),
    ),
  );
}

function encodeMeasuredRecords(
  records: RecordV2[],
  headerFlags: number,
  ctx: EncodeContext,
): ArrayBuffer {
  const instanceTextProjection =
    ctx.textLayoutMetrics === undefined
      ? createActiveInstanceTextLayoutProjection()
      : createInstanceTextLayoutProjection(
          ctx.textLayoutMetrics,
          ctx.maxInstanceTextMeasurementBytes,
        );
  const isActiveUpsert = (
    record: RecordV2,
  ): record is Extract<
    RecordV2,
    { op: typeof OPS.UPSERT | typeof OPS.POSITION }
  > =>
    (record.op === OPS.UPSERT || record.op === OPS.POSITION) &&
    (record.sourcePageId === undefined ||
      ctx.instanceResolution === undefined ||
      record.sourcePageId === ctx.instanceResolution.pageId);
  const activeNodes: BaseNode[] = [];
  let requiresLayout = false;
  for (const record of records) {
    if (!isActiveUpsert(record)) continue;
    const node = record.node;
    activeNodes.push(node);
    // POSITION writes only X/Y. Ordinary roots have no instance or enclosing
    // Flex geometry to settle; unchanged children do not require a walk.
    // Inspect every original record, including duplicates: an unsafe earlier
    // record must still force the complete batch through layout projection.
    requiresLayout ||=
      record.op === OPS.UPSERT ||
      node.parentId !== null ||
      node.components.instance !== undefined ||
      node.components.children?.flexLayout !== undefined;
  }
  const projection = requiresLayout
    ? projectWireAutoLayout(
        activeNodes,
        ctx.graph,
        ctx.instanceResolution,
        ctx.effectiveScene,
        instanceTextProjection,
        (id) => ctx.registry.projectedTransform(id),
      )
    : undefined;
  if (projection !== undefined) appendReflowedRecords(records, projection, ctx);
  let projectedNodes: ReadonlyMap<string, BaseNode>;
  if (projection !== undefined) {
    projectedNodes = projection.nodes;
  } else {
    // Preserve the projector's last-input-wins semantics for duplicate IDs.
    // This map belongs to this encoding call; no retained preview state.
    const positions = new Map<string, BaseNode>();
    for (const node of activeNodes) positions.set(node.id, node);
    projectedNodes = positions;
  }
  let targets: InstanceSwapTarget[] | undefined;
  const onSwapTarget = (target: InstanceSwapTarget) => {
    (targets ??= []).push(target);
  };
  const recordBatch = instanceRecordBatch(ctx, projection);
  const measure = (record: RecordV2): RecordPlan => {
    if (isActiveUpsert(record)) {
      const node = projectedNodes.get(record.node.id);
      if (node !== undefined) record = { ...record, node };
    }
    if (record.op === OPS.UPSERT) {
      const active: boolean = isActiveUpsert(record);
      const baseResolution = active
        ? projection?.resolution
        : ctx.instanceResolution;
      const instanceResolution =
        baseResolution === undefined
          ? undefined
          : {
              ...baseResolution,
              pageId: record.sourcePageId ?? baseResolution.pageId,
              onSwapTarget,
            };
      const { node, sourcePageId, sourceScene } = record;
      const collect = (occurrence: ResolveInstanceTreeResult | undefined) =>
        sectionsOf(
          node,
          active
            ? (projection?.graph ?? ctx.graph)
            : (sourceScene ?? ctx.graph),
          ctx.registry,
          instanceResolution,
          // Another page's instances keep the text boxes their page stored: a
          // measurement this batch puts off is owed to this page's nodes only.
          active ? instanceTextProjection : undefined,
          occurrence,
          recordBatch,
        );
      let refused = false;
      const sections = active
        ? collect(projection?.occurrences.get(node.id))
        : recordBatch.skipsRecords(node, sourcePageId!)
          ? collect(NO_RECORDS)
          : readDefinition(
              node.id,
              () => collect(undefined),
              () => {
                targets = undefined;
                refused = true;
                return collect(NO_RECORDS);
              },
            );
      if (record.node.components.instance && instanceResolution) {
        ctx.foreignSwaps?.(record.node, targets, records, refused);
        targets = undefined;
      }
      return {
        record,
        sections,
        bodyLen: UPSERT_CORE_SIZE + measureNodeSections(sections, ctx.registry),
      };
    }
    if (record.op === OPS.POSITION)
      return { record, bodyLen: POSITION_RECORD_SIZE };
    if (record.op === OPS.FILLS) {
      const sections = fillsSection(record.node);
      return {
        record,
        sections,
        bodyLen:
          FILLS_BODY_HEADER_SIZE + measureNodeSections(sections, ctx.registry),
      };
    }
    if (record.op === OPS.REMOVE) return { record, bodyLen: REMOVE_SIZE };
    return {
      record,
      bodyLen:
        REORDER_BODY_HEADER_SIZE +
        REORDER_CHILD_ID_SIZE * record.childIds.length,
    };
  };
  // Measuring an instance can append hidden definitions with swaps of their
  // own. Visit them in this same batch, without another occurrence walk.
  const plans: RecordPlan[] = [];
  for (const record of records) plans.push(measure(record));

  const total = plans.reduce(
    (n, p) => n + RECORD_TAG_V2_SIZE + p.bodyLen,
    HEADER_SIZE,
  );
  if (
    instanceTextProjection !== undefined &&
    instanceTextProjection.deferredInstanceIds.size > 0
  ) {
    ctx.onDeferredInstanceText?.(
      instanceTextProjection.deferredInstanceIds,
      instanceTextProjection.chargedKeys,
    );
  }
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  writeHeaderV2(view, records.length, headerFlags);

  let off = HEADER_SIZE;
  for (const plan of plans) {
    // Record tag: op u8 + pad u8x3 + bodyLen u32.
    view.setUint8(off, plan.record.op);
    view.setUint32(off + 4, plan.bodyLen, true);
    const bodyOff = off + RECORD_TAG_V2_SIZE;

    if (plan.record.op === OPS.UPSERT && plan.sections !== undefined) {
      const variant = writeCore(
        view,
        bodyOff,
        plan.record.node,
        plan.record.parentId,
        plan.sections,
        ctx,
        plan.record.sourcePageId,
      );
      const sections = plan.sections;
      ctx.recordVariantUsers?.(plan.record.node.id, variant, sections);
      ctx.registry.recordRepeatedPaint(
        plan.record.node.id,
        sections.instanceOverrides?.records.some(
          (record) => (record.sections.mask & REPEATED_PAINT) !== 0,
        ) ?? false,
      );
      const end = ctx.registry.recordNodeResources(plan.record.node.id, () =>
        encodeNodeSections(
          view,
          bodyOff + UPSERT_CORE_SIZE,
          sections,
          ctx.registry,
        ),
      );
      // Measure/write drift assertion (kept in production): a measure* twin
      // disagreeing with its encode* would silently desync every subsequent
      // record for the Rust reader; fail loudly at the source instead.
      if (end !== bodyOff + plan.bodyLen) {
        throw new Error(
          `DeltaSerializerV2: measured bodyLen ${plan.bodyLen} but wrote ` +
            `${end - bodyOff} bytes (drift ${end - (bodyOff + plan.bodyLen)}) ` +
            `for node ${plan.record.node.id} (${plan.record.node.type})`,
        );
      }
    } else if (plan.record.op === OPS.POSITION) {
      // Absolute canonical projected f32 x/y, previously emitted identity only.
      const id = ctx.registry.internedId(plan.record.node.id);
      if (id === undefined)
        throw new Error('POSITION requires previously interned identity');
      view.setUint32(bodyOff + POSITION_OFFSETS.id, id, true);
      setWireF32(
        view,
        bodyOff + POSITION_OFFSETS.x,
        plan.record.node.components.transform.x,
        true,
      );
      setWireF32(
        view,
        bodyOff + POSITION_OFFSETS.y,
        plan.record.node.components.transform.y,
        true,
      );
      // Retain prior nodeAssetSources: no section changed, no references cleared.
    } else if (plan.record.op === OPS.FILLS && plan.sections !== undefined) {
      const id = ctx.registry.internedId(plan.record.node.id);
      if (id === undefined)
        throw new Error('FILLS requires previously interned identity');
      view.setUint32(bodyOff, id, true);
      encodeNodeSections(
        view,
        bodyOff + FILLS_BODY_HEADER_SIZE,
        plan.sections,
        ctx.registry,
      );
    } else if (plan.record.op === OPS.REMOVE) {
      view.setUint32(bodyOff, plan.record.removeId, true);
    } else if (plan.record.op === OPS.REORDER) {
      view.setUint32(bodyOff, plan.record.parent, true);
      view.setUint32(bodyOff + 4, plan.record.childIds.length, true);
      plan.record.childIds.forEach((childId, i) => {
        view.setUint32(
          bodyOff + REORDER_BODY_HEADER_SIZE + i * REORDER_CHILD_ID_SIZE,
          childId,
          true,
        );
      });
    }
    off = bodyOff + plan.bodyLen;
  }
  // Modifiers must use the box we actually encoded, not the authored box
  // that wire-only Auto Layout just replaced. Publish only after encoding succeeds.
  for (const record of records) {
    if (!isActiveUpsert(record)) continue;
    const emitted = projectedNodes.get(record.node.id) ?? record.node;
    ctx.registry.recordProjectedTransform(
      record.node.id,
      record.node.components.transform,
      emitted.components.transform,
    );
  }
  return buf;
}

/** Definitions are retired only after the new instance records establish
 * which variants the receiver still draws. Append their REMOVE records last. */
export function appendDefinitionRemovals(
  delta: ArrayBuffer,
  removals: readonly number[],
): ArrayBuffer {
  const stride = RECORD_TAG_V2_SIZE + REMOVE_SIZE;
  const buffer = new ArrayBuffer(delta.byteLength + stride * removals.length);
  new Uint8Array(buffer).set(new Uint8Array(delta));
  const view = new DataView(buffer);
  const count = view.getUint32(HEADER_OFFSETS.count, true);
  view.setUint32(HEADER_OFFSETS.count, count + removals.length, true);
  let offset = delta.byteLength;
  for (const id of removals) {
    view.setUint8(offset, OPS.REMOVE);
    view.setUint32(offset + 4, REMOVE_SIZE, true);
    view.setUint32(offset + RECORD_TAG_V2_SIZE, id, true);
    offset += stride;
  }
  return buffer;
}
