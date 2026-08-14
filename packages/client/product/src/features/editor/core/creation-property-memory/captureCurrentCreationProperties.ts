import {
  getCreationDefinitionByType,
  NODE_TYPES,
  snapshotCreationPropertiesForNode,
  type BaseNode,
  type CreationPropertiesFor,
  type NodeType,
} from '@repo/engine/nodes';
import type { SceneTarget } from '@repo/engine/scene';
import { captureTextCreationProperties } from '@/features/editor/core/text-creation-properties/captureTextCreationProperties';
import { creationPropertyMemory } from './creationPropertyMemory';
import {
  creationPropertyNodes,
  currentCreationPropertyCaptureContext,
  type CreationPropertyCaptureContext,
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

type Snapshot = object;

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
      field.equals(Reflect.get(first, key), Reflect.get(snapshot, key)),
    ),
  );
}

export function captureCreationPropertiesFromNodes(
  nodes: readonly BaseNode[],
  target: CreationPropertyCaptureTarget,
  externalAdapters: ExternalCreationPropertyCaptureAdapters,
): void {
  const snapshotsByType = new Map<NodeType, Array<Snapshot | null>>();
  for (const node of nodes) {
    const captured = snapshotCreationPropertiesForNode(node);
    if (!captured) continue;
    const snapshots = snapshotsByType.get(captured.type);
    const snapshot = captured.properties;
    if (snapshots) snapshots.push(snapshot);
    else snapshotsByType.set(captured.type, [snapshot]);
  }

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

    const candidates = snapshotsByType.get(type);
    if (
      !candidates ||
      candidates.length === 0 ||
      candidates.some((snapshot) => snapshot === null)
    ) {
      continue;
    }
    const completeSnapshots = candidates.filter(
      (snapshot): snapshot is Snapshot => snapshot !== null,
    );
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

function externalCaptureAdapters(
  context: CreationPropertyCaptureContext,
): ExternalCreationPropertyCaptureAdapters {
  return {
    text: (nodes, target) =>
      captureTextCreationProperties(
        {
          nodes,
          isVariableResolvable: context.isVariableResolvable,
        },
        {
          capture: (_type, value) => target.capture('text', value),
        },
      ),
  };
}

export function captureCreationProperties(
  targets: Iterable<SceneTarget>,
  context: CreationPropertyCaptureContext,
): void {
  captureCreationPropertiesFromNodes(
    creationPropertyNodes(targets, context),
    creationPropertyMemory,
    externalCaptureAdapters(context),
  );
}

export function captureCurrentCreationProperties(
  targets: Iterable<SceneTarget>,
): void {
  const context = currentCreationPropertyCaptureContext();
  if (context) captureCreationProperties(targets, context);
}

export function createCurrentCreationPropertyCapture():
  | ((targets: readonly SceneTarget[]) => void)
  | null {
  const context = currentCreationPropertyCaptureContext();
  if (!context) return null;
  return (targets) => captureCreationProperties(targets, context);
}
