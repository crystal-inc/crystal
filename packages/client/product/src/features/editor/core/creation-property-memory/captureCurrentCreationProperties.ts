import {
  getCreationDefinitionByType,
  NODE_TYPES,
  snapshotCreationPropertiesForNode,
  type BaseNode,
  type CreationPropertiesFor,
  type NodeType,
} from '@repo/engine/nodes';
import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';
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
          isTokenResolvable: context.isTokenResolvable,
        },
        {
          capture: (_type, value) => target.capture('text', value),
        },
      ),
  };
}

/**
 * What one capture read: the graph's own node values (identity-stable while
 * unchanged) and each text body's revision. A capture that resolved a member
 * through a component, or missed one, reads more than this can name: `null`.
 */
export interface CreationPropertyReads {
  readonly graph: SceneGraphLike;
  readonly nodes: readonly BaseNode[];
  readonly bodies: readonly (number | undefined)[];
}

/** Whether every value a capture read is still what the graph holds. */
export function creationPropertyReadsAreCurrent(
  reads: CreationPropertyReads,
  graph: SceneGraphLike,
): boolean {
  if (reads.graph !== graph) return false;
  for (let index = 0; index < reads.nodes.length; index += 1) {
    const node = reads.nodes[index]!;
    if (graph.getNode(node.id) !== node) return false;
    if (
      node.components.text !== undefined &&
      graph.getTextBodyRevision(node.id) !== reads.bodies[index]
    )
      return false;
  }
  return true;
}

export function captureCreationProperties(
  targets: Iterable<SceneTarget>,
  context: CreationPropertyCaptureContext,
): CreationPropertyReads | null {
  const list = [...targets];
  const nodes = creationPropertyNodes(list, context);
  captureCreationPropertiesFromNodes(
    nodes,
    creationPropertyMemory,
    externalCaptureAdapters(context),
  );
  if (nodes.length !== list.length) return null;
  const bodies: (number | undefined)[] = [];
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const target = list[index]!;
    if (
      target.kind !== 'node' ||
      context.graph.getNode(target.nodeId) !== node
    )
      return null;
    bodies.push(
      node.components.text === undefined
        ? undefined
        : context.graph.getTextBodyRevision(node.id),
    );
  }
  return { graph: context.graph, nodes, bodies };
}

export function captureCurrentCreationProperties(
  targets: Iterable<SceneTarget>,
): CreationPropertyReads | null {
  const context = currentCreationPropertyCaptureContext();
  return context ? captureCreationProperties(targets, context) : null;
}

export function createCurrentCreationPropertyCapture():
  | ((targets: readonly SceneTarget[]) => void)
  | null {
  const context = currentCreationPropertyCaptureContext();
  if (!context) return null;
  return (targets) => captureCreationProperties(targets, context);
}
