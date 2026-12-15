import type { JsonValue, PluginOperationKind } from '@crystal/plugin-runtime';
import { DEGRADE_FIELDS, type DegradeWarning } from '../../degrade';
import {
  nodeId,
  type NodeId,
  type NodeSnapshot,
  type Operation,
  type ReadableNodeKind,
} from '../../ir/operation';
import type { HostBackend } from '../HostBackend';
import { createCrystalCapabilities } from './capabilities';
import { encodeCrystalRpcOperations } from './compatibility/index';

export type CrystalRpc = (
  method: string,
  params: JsonValue,
) => Promise<JsonValue>;

type OperationPermissionContractIsTotal = [Operation['kind']] extends [
  PluginOperationKind,
]
  ? [PluginOperationKind] extends [Operation['kind']]
    ? true
    : never
  : never;
const operationPermissionContractIsTotal: OperationPermissionContractIsTotal = true;
void operationPermissionContractIsTotal;

const NODE_KINDS = new Set<ReadableNodeKind>([
  'rect',
  'ellipse',
  'frame',
  'text',
  'line',
  'group',
  'arrow',
  'image',
  'path',
  'slice',
  'section',
]);
const DEGRADE_FIELD_SET = new Set<string>(DEGRADE_FIELDS);

function record(
  value: JsonValue,
): Readonly<Record<string, JsonValue>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, JsonValue>>)
    : undefined;
}

function finiteNumber(value: JsonValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function snapshot(value: JsonValue): NodeSnapshot | undefined {
  const candidate = record(value);
  if (
    !candidate ||
    typeof candidate.id !== 'string' ||
    typeof candidate.kind !== 'string' ||
    !NODE_KINDS.has(candidate.kind as ReadableNodeKind) ||
    !finiteNumber(candidate.x) ||
    !finiteNumber(candidate.y) ||
    !finiteNumber(candidate.width) ||
    !finiteNumber(candidate.height) ||
    !finiteNumber(candidate.rotation) ||
    typeof candidate.name !== 'string' ||
    !finiteNumber(candidate.opacity) ||
    typeof candidate.visible !== 'boolean' ||
    typeof candidate.locked !== 'boolean'
  ) {
    return undefined;
  }
  return {
    id: nodeId(candidate.id),
    kind: candidate.kind as ReadableNodeKind,
    x: candidate.x,
    y: candidate.y,
    width: candidate.width,
    height: candidate.height,
    rotation: candidate.rotation,
    name: candidate.name,
    opacity: candidate.opacity,
    visible: candidate.visible,
    locked: candidate.locked,
  };
}

function warning(value: JsonValue): DegradeWarning | undefined {
  const candidate = record(value);
  if (
    !candidate ||
    candidate.host !== 'crystal' ||
    typeof candidate.ref !== 'string' ||
    typeof candidate.field !== 'string' ||
    !DEGRADE_FIELD_SET.has(candidate.field) ||
    typeof candidate.reason !== 'string' ||
    !Object.hasOwn(candidate, 'from') ||
    !Object.hasOwn(candidate, 'to')
  ) {
    return undefined;
  }
  return {
    host: 'crystal',
    ref: nodeId(candidate.ref),
    field: candidate.field as DegradeWarning['field'],
    reason: candidate.reason,
    from: candidate.from,
    to: candidate.to,
  };
}

function invalid(method: string): Error {
  return new Error(`invalid ${method} response from Crystal host`);
}

/** HostBackend projection for the capability-only QuickJS realm. */
export function createCrystalRpcBackend(rpc: CrystalRpc): HostBackend {
  let nextId = 0;
  return {
    capabilities: createCrystalCapabilities(),
    async selection() {
      const response = record(await rpc('document.selection', null));
      if (
        !response ||
        !Array.isArray(response.nodeIds) ||
        response.nodeIds.some((id) => typeof id !== 'string')
      ) {
        throw invalid('document.selection');
      }
      return response.nodeIds.map((id) => nodeId(id as string));
    },
    async hydrate(ids) {
      if (ids.length === 0) return new Map();
      const response = record(await rpc('document.hydrate', { nodeIds: ids }));
      if (!response || !Array.isArray(response.nodes))
        throw invalid('document.hydrate');
      const nodes = response.nodes.map(snapshot);
      if (nodes.some((node) => node === undefined))
        throw invalid('document.hydrate');
      return new Map(nodes.map((node) => [node!.id, node!]));
    },
    async commit(label, operations) {
      const response = record(
        await rpc('workspace.applyOperations', {
          label,
          operations: encodeCrystalRpcOperations(operations),
        } as unknown as JsonValue),
      );
      if (
        !response ||
        !Array.isArray(response.warnings) ||
        (response.additionalWarnings !== undefined &&
          !Array.isArray(response.additionalWarnings))
      )
        throw invalid('workspace.applyOperations');
      const warnings = [
        ...response.warnings,
        ...(response.additionalWarnings ?? []),
      ].map(warning);
      if (warnings.some((item) => item === undefined))
        throw invalid('workspace.applyOperations');
      return warnings as DegradeWarning[];
    },
    newId(): NodeId {
      nextId += 1;
      return nodeId(`crystal-tmp-${nextId}`);
    },
  };
}
