import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { ResolveInstanceTreeInput } from '@repo/engine/scene';
import { getActiveTextLayoutMetricsProvider } from '../../text-metrics';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
  type TextLayoutMetricsProvider,
} from '../../text-metrics/types';
import { measureTextIntrinsic, textBoxFromMetrics } from './textIntrinsicSize';

/** One bounded canonical-text projection shared by a synchronous occurrence batch. */
export interface InstanceTextLayoutProjection {
  readonly provider: TextLayoutMetricsProvider;
  readonly maxBytes: number;
  readonly admittedBytes: number;
  readonly admission: TextMeasurementAdmission;
  readonly projectedNodes: Map<string, BaseNode>;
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
  return {
    provider,
    maxBytes,
    get admittedBytes() {
      return admittedBytes;
    },
    projectedNodes: new Map(),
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
  };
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
    : occurrenceMeasurementKey(instanceId, occurrenceKey);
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
    }
    projection.projectedNodes.set(projectionKey, node);
    return node;
  }
  projection.admittedInstanceIds.add(instanceId);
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
): ResolveInstanceTreeInput['projectLayoutNode'] {
  return instanceLayoutNodeProjector(
    createInstanceTextLayoutProjection(provider, maxBytes),
  );
}

/** Bind an owned admission batch when its caller also schedules deferred roots. */
export function instanceLayoutNodeProjector(
  projection: InstanceTextLayoutProjection | undefined,
): ResolveInstanceTreeInput['projectLayoutNode'] {
  return projection
    ? (node, key, source, instanceId) =>
        projectInstanceLayoutNode(projection, instanceId, node, key, source)
    : undefined;
}
