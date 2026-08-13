import {
  getCreationDefinitionByType,
  NODE_TYPES,
  type BaseNode,
  type CreationPropertiesFor,
  type NodeType,
} from '@repo/engine/nodes';
import type { SceneTarget } from '@repo/engine/scene';
import { captureTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureTextCreationProperties';
import { creationPropertyMemory } from './creationPropertyMemory';
import {
  currentCreationPropertyNodes,
  isCurrentVariableResolvable,
} from './currentCreationPropertyContext';

export interface CreationPropertyCaptureTarget {
  capture<Type extends NodeType>(
    type: Type,
    value: CreationPropertiesFor<Type>,
  ): boolean;
}

export type ExternalCreationPropertyCaptureAdapters = Partial<
  Record<
    NodeType,
    (nodes: readonly BaseNode[], target: CreationPropertyCaptureTarget) => void
  >
>;

type Snapshot = Record<string, unknown>;

function snapshotsAgree(
  snapshots: readonly Snapshot[],
  fields: Record<
    string,
    { readonly equals: (left: unknown, right: unknown) => boolean }
  >,
): boolean {
  const first = snapshots[0];
  if (!first) return false;
  return snapshots.every((snapshot) =>
    Object.entries(fields).every(([key, field]) =>
      field.equals(first[key], snapshot[key]),
    ),
  );
}

export function captureCreationPropertiesFromNodes(
  nodes: readonly BaseNode[],
  target: CreationPropertyCaptureTarget,
  externalAdapters: ExternalCreationPropertyCaptureAdapters,
): void {
  for (const type of NODE_TYPES) {
    const propertyMemory = getCreationDefinitionByType(type).propertyMemory;
    if (propertyMemory === null) continue;

    if (propertyMemory.capture.kind === 'external') {
      const adapter = externalAdapters[type];
      if (!adapter) {
        throw new Error(
          `Missing external creation-property capture adapter: ${type}`,
        );
      }
      adapter(nodes, target);
      continue;
    }

    const candidates = nodes.filter((node) => node.type === type);
    if (candidates.length === 0) continue;

    const snapshot = propertyMemory.capture.snapshot as (
      node: BaseNode,
    ) => Snapshot | null;
    const snapshots = candidates.map(snapshot);
    if (snapshots.some((snapshot) => snapshot === null)) continue;
    const completeSnapshots = snapshots as readonly Snapshot[];
    if (
      !snapshotsAgree(
        completeSnapshots,
        propertyMemory.fields as unknown as Record<
          string,
          { readonly equals: (left: unknown, right: unknown) => boolean }
        >,
      )
    ) {
      continue;
    }

    target.capture(
      type,
      completeSnapshots[0] as unknown as CreationPropertiesFor<typeof type>,
    );
  }
}

const CURRENT_EXTERNAL_CAPTURE_ADAPTERS: ExternalCreationPropertyCaptureAdapters =
  {
    text: (nodes, target) =>
      captureTextCreationProperties(
        {
          nodes,
          isVariableResolvable: isCurrentVariableResolvable,
        },
        {
          capture: (_type, value) => target.capture('text', value),
        },
      ),
  };

export function captureCurrentCreationProperties(
  targets: Iterable<SceneTarget>,
): void {
  captureCreationPropertiesFromNodes(
    currentCreationPropertyNodes(targets),
    creationPropertyMemory,
    CURRENT_EXTERNAL_CAPTURE_ADAPTERS,
  );
}
