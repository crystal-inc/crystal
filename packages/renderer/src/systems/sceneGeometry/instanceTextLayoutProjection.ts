import {
  hasComponent,
  type BaseNode,
  type TextComponent,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { OccurrenceLayoutProjector } from '@repo/engine/scene';
import { getActiveTextLayoutMetricsProvider } from '../../text-metrics';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
  type TextLayoutMetricsProvider,
} from '../../text-metrics/types';
import {
  measureTextIntrinsic,
  rememberMeasuredAs,
  textBoxFromMetrics,
} from './textIntrinsicSize';

/** One bounded canonical-text projection shared by a synchronous occurrence batch. */
export interface InstanceTextLayoutProjection {
  readonly provider: TextLayoutMetricsProvider;
  readonly maxBytes: number;
  readonly admittedBytes: number;
  readonly admission: TextMeasurementAdmission;
  readonly projectedNodes: Map<string, BaseNode>;
  /** The ledger keys of texts no source layer holds, by text and then box. */
  readonly overriddenTextKeys: Map<TextComponent, Map<string, string>>;
  /** The ledger keys those texts were answered under, by the instance that
   * shows them and then by occurrence. */
  readonly answeredTextKeys: Map<string, Map<number, string>>;
  /**
   * Instances with occurrence text that fit the per-request limit but not
   * what was left of this batch's budget. Their occurrences went out with
   * their source boxes; the serializer re-encodes them in a later batch.
   */
  readonly deferredInstanceIds: Set<string>;
  readonly admittedInstanceIds: Set<string>;
  readonly refusedInstanceIds: Set<string>;
  /** Ledger keys of the texts this batch's budget was spent on. */
  readonly chargedKeys: ReadonlySet<string>;
  /** Ledger keys of the occurrences deferred (not refused) in this batch. */
  readonly deferredKeys: ReadonlySet<string>;
  /** Occurrences too large for the per-node canonical text contract. */
  readonly refusedKeys: ReadonlySet<string>;
  /**
   * The projector of this batch. One serves every instance of it: readers
   * that share laid-out instances recognise the batch by it.
   */
  readonly project: OccurrenceLayoutProjector;
}

/** The ledger key one occurrence's measurement is charged under. */
function occurrenceMeasurementKey(
  instanceId: string,
  occurrenceKey: number,
): string {
  return `instance-occurrence:${instanceId}:${occurrenceKey}`;
}

export function createActiveInstanceTextLayoutProjection():
  InstanceTextLayoutProjection | undefined {
  return createInstanceTextLayoutProjection(
    getActiveTextLayoutMetricsProvider(),
  );
}

/** Capture the caller's bound provider; no provider keeps last committed geometry. */
export function createInstanceTextLayoutProjection(
  provider: TextLayoutMetricsProvider | null | undefined,
  maxBytes = MAX_SYNC_TEXT_MEASUREMENT_BYTES,
): InstanceTextLayoutProjection | undefined {
  if (!provider) return undefined;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < MAX_SYNC_TEXT_MEASUREMENT_BYTES ||
    maxBytes > MAX_TEXT_MEASUREMENT_BYTES_PER_PASS
  )
    throw new RangeError(
      'instance text batch budget is outside the canonical bounds',
    );

  let admittedBytes = 0;
  let exhausted = false;
  const chargedKeys = new Set<string>();
  const deferredKeys = new Set<string>();
  const refusedKeys = new Set<string>();
  const projection: InstanceTextLayoutProjection = {
    provider,
    maxBytes,
    get admittedBytes() {
      return admittedBytes;
    },
    projectedNodes: new Map(),
    overriddenTextKeys: new Map(),
    answeredTextKeys: new Map(),
    deferredInstanceIds: new Set(),
    admittedInstanceIds: new Set(),
    refusedInstanceIds: new Set(),
    chargedKeys,
    deferredKeys,
    refusedKeys,
    admission: {
      get exhausted() {
        return exhausted;
      },
      admit(nodeId, encodedBytes) {
        if (encodedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES)
          refusedKeys.add(nodeId);
        if (exhausted || admittedBytes + encodedBytes > maxBytes) {
          // Within the per-request limit, a later batch can admit it; beyond
          // it no batch can, and the occurrence simply keeps its source box.
          if (encodedBytes <= MAX_SYNC_TEXT_MEASUREMENT_BYTES) {
            deferredKeys.add(nodeId);
          }
          exhausted = true;
          throw new TextLayoutMetricsError(
            `the instance wire batch admitted ${admittedBytes} document bytes; node ${nodeId} needs ${encodedBytes} more than the ${maxBytes}-byte batch limit`,
            'measurement-limit-exceeded',
          );
        }
        admittedBytes += encodedBytes;
        chargedKeys.add(nodeId);
      },
      defer(nodeId) {
        deferredKeys.add(nodeId);
      },
      // A refusal is re-reported from the measurement cache without being
      // charged; the wire has no diagnostic channel, so there is nothing more
      // to record: the occurrence keeps its source box.
      refuse(nodeId) {
        refusedKeys.add(nodeId);
      },
    },
    project: Object.assign(
      (
        node: BaseNode,
        occurrenceKey: number,
        sourceNode: BaseNode,
        instanceId: string,
      ) =>
        projectInstanceLayoutNode(
          projection,
          instanceId,
          node,
          occurrenceKey,
          sourceNode,
        ),
      {
        // An instance shown with another's layers has its text measured, or
        // still to be measured, exactly as far as that one.
        adopt: (instanceId: string, likeInstanceId: string) => {
          for (const ids of [
            projection.admittedInstanceIds,
            projection.deferredInstanceIds,
            projection.refusedInstanceIds,
          ])
            if (ids.has(likeInstanceId)) ids.add(instanceId);
          const answered = projection.answeredTextKeys.get(likeInstanceId);
          if (answered === undefined) return;
          for (const [occurrenceKey, key] of answered)
            rememberMeasuredAs(
              projection.provider,
              key,
              occurrenceMeasurementKey(instanceId, occurrenceKey),
            );
        },
      },
    ),
  };
  return projection;
}

/**
 * The ledger key for a text its source layer does not hold. The resolver hands
 * out one value for one source text and one override, so an instance inside a
 * component shows the same value wherever the component is placed: placements
 * that also agree on the box share the first one's measurement and charge.
 */
function overriddenTextKey(
  projection: InstanceTextLayoutProjection,
  text: TextComponent,
  { width, height }: TransformComponent,
  instanceId: string,
  occurrenceKey: number,
): string {
  let byBox = projection.overriddenTextKeys.get(text);
  if (byBox === undefined) {
    byBox = new Map();
    projection.overriddenTextKeys.set(text, byBox);
  }
  const box = `${width}:${height}`;
  let key = byBox.get(box);
  if (key === undefined) {
    key = occurrenceMeasurementKey(instanceId, occurrenceKey);
    byBox.set(box, key);
  }
  return key;
}

/**
 * Note which measurement answers for one occurrence, and keep it under the
 * occurrence's own name too: a reader that comes to this instance by itself
 * asks by that name, whichever instance the text was measured for.
 */
function noteAnsweredText(
  projection: InstanceTextLayoutProjection,
  measurementKey: string,
  instanceId: string,
  occurrenceKey: number,
): void {
  let answered = projection.answeredTextKeys.get(instanceId);
  if (answered === undefined) {
    answered = new Map();
    projection.answeredTextKeys.set(instanceId, answered);
  }
  answered.set(occurrenceKey, measurementKey);
  const ownKey = occurrenceMeasurementKey(instanceId, occurrenceKey);
  if (ownKey !== measurementKey)
    rememberMeasuredAs(projection.provider, measurementKey, ownKey);
}

/** Project one effective virtual occurrence before engine-owned Flex runs. */
export function projectInstanceLayoutNode(
  projection: InstanceTextLayoutProjection | undefined,
  instanceId: string,
  node: BaseNode,
  occurrenceKey: number,
  sourceNode: BaseNode,
): BaseNode {
  const projectionKey = `${instanceId}:${occurrenceKey}`;
  const cached = projection?.projectedNodes.get(projectionKey);
  if (cached !== undefined) return cached;
  if (
    projection === undefined ||
    !hasComponent(node, 'text') ||
    node.components.text.autoResize === 'fixed'
  ) {
    return node;
  }

  const transform = node.components.transform;
  // An unchanged source box may still predate this view's text metrics. Measure
  // it under the physical source identity so sibling instances and the physical
  // text stage reuse one answer and one admission charge.
  const unchangedSource =
    node.components.text === sourceNode.components.text &&
    transform.width === sourceNode.components.transform.width &&
    transform.height === sourceNode.components.transform.height;
  const measurementKey = unchangedSource
    ? sourceNode.id
    : overriddenTextKey(
        projection,
        node.components.text,
        transform,
        instanceId,
        occurrenceKey,
      );
  let metrics;
  try {
    metrics = measureTextIntrinsic(
      projection.provider,
      measurementKey,
      node.components.text,
      transform,
      undefined,
      projection.admission,
    );
  } catch (error) {
    if (!(error instanceof TextLayoutMetricsError)) throw error;
    // The same failure Scene Geometry absorbs, absorbed the same way: the
    // occurrence keeps the box it already has. Remembered for the batch so the
    // outer Flex projection and the occurrence records agree on it.
    if (projection.deferredKeys.has(measurementKey)) {
      projection.deferredInstanceIds.add(instanceId);
    }
    if (projection.refusedKeys.has(measurementKey)) {
      projection.refusedInstanceIds.add(instanceId);
      if (!unchangedSource)
        noteAnsweredText(projection, measurementKey, instanceId, occurrenceKey);
    }
    projection.projectedNodes.set(projectionKey, node);
    return node;
  }
  projection.admittedInstanceIds.add(instanceId);
  if (!unchangedSource)
    noteAnsweredText(projection, measurementKey, instanceId, occurrenceKey);
  const box = textBoxFromMetrics(
    node.components.text.autoResize,
    metrics,
    transform,
  );
  const projected =
    box.width === transform.width && box.height === transform.height
      ? node
      : {
          ...node,
          components: {
            ...node.components,
            transform: { ...transform, ...box },
          },
        };
  projection.projectedNodes.set(projectionKey, projected);
  return projected;
}

/** One renderer read owns one bounded projector, shared by all of its target queries. */
export function createInstanceLayoutNodeProjector(
  provider: TextLayoutMetricsProvider | null | undefined,
  maxBytes = MAX_SYNC_TEXT_MEASUREMENT_BYTES,
): OccurrenceLayoutProjector | undefined {
  return createInstanceTextLayoutProjection(provider, maxBytes)?.project;
}
