import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { getActiveTextLayoutMetricsProvider } from '../../text-metrics';
import {
  MAX_SYNC_TEXT_MEASUREMENT_BYTES,
  TextLayoutMetricsError,
  type TextMeasurementAdmission,
  type TextLayoutMetricsProvider,
} from '../../text-metrics/types';
import {
  measureTextIntrinsic,
  textBoxFromMetrics,
} from '../../systems/sceneGeometry/textIntrinsicSize';

/** One bounded canonical-text projection shared by a synchronous occurrence batch. */
export interface InstanceTextLayoutProjection {
  readonly provider: TextLayoutMetricsProvider;
  readonly admission: TextMeasurementAdmission;
  readonly projectedNodes: Map<string, BaseNode>;
}

export function createActiveInstanceTextLayoutProjection():
  | InstanceTextLayoutProjection
  | undefined {
  return createInstanceTextLayoutProjection(
    getActiveTextLayoutMetricsProvider(),
  );
}

/** Capture the caller's bound provider; no provider keeps last committed geometry. */
export function createInstanceTextLayoutProjection(
  provider: TextLayoutMetricsProvider | null | undefined,
): InstanceTextLayoutProjection | undefined {
  if (!provider) return undefined;

  let admittedBytes = 0;
  let exhausted = false;
  return {
    provider,
    projectedNodes: new Map(),
    admission: {
      get exhausted() {
        return exhausted;
      },
      admit(nodeId, encodedBytes) {
        if (
          exhausted ||
          admittedBytes + encodedBytes > MAX_SYNC_TEXT_MEASUREMENT_BYTES
        ) {
          exhausted = true;
          throw new TextLayoutMetricsError(
            `the instance wire batch admitted ${admittedBytes} document bytes; node ${nodeId} needs ${encodedBytes} more than the ${MAX_SYNC_TEXT_MEASUREMENT_BYTES}-byte synchronous limit`,
            'measurement-limit-exceeded',
          );
        }
        admittedBytes += encodedBytes;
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
    node.components.text.autoResize === 'fixed' ||
    (node.components.text === sourceNode.components.text &&
      node.components.transform.width ===
        sourceNode.components.transform.width &&
      node.components.transform.height ===
        sourceNode.components.transform.height)
  ) {
    return node;
  }

  const transform = node.components.transform;
  const metrics = measureTextIntrinsic(
    projection.provider,
    `instance-occurrence:${instanceId}:${occurrenceKey}`,
    node.components.text,
    transform,
    undefined,
    projection.admission,
  );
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
