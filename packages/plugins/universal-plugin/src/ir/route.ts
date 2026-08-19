import { type CornerRadius, type NodeId, type Operation, type OperationKind } from './operation';
import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../effect';
import type { Constraints } from '../constraints';
import type { LayoutGrid } from '../layoutGrid';
import { descriptorForConfigField, type OpKind } from '../capabilities/descriptor';

/**
 * Compile-time-total routing ledger. `internal` means the IR variant exists but
 * no public capability descriptor may advertise it until a later complete route
 * is added. New Operation variants cannot silently inherit a default.
 */
export const OPERATION_ROUTE_KINDS = {
  create: 'create',
  'place-node': 'direct',
  'create-component': 'direct',
  'create-component-set': 'direct',
  'create-instance': 'direct',
  group: 'direct',
  ungroup: 'direct',
  'set-scalar': 'config',
  'set-fills': 'config',
  'set-strokes': 'config',
  'set-effects': 'config',
  'set-text': 'config',
  'set-image-properties': 'direct',
  'set-flex-layout': 'direct',
  'set-flex-child': 'direct',
  'create-variable-set': 'direct',
  'create-variable': 'direct',
  'set-private-plugin-data': 'direct',
  'set-shared-plugin-data': 'direct',
  'set-corner': 'config',
  'set-constraints': 'config',
  'set-layout-grids': 'config',
  'set-component-property': 'direct',
  remove: 'direct',
} as const satisfies Record<OperationKind, 'create' | 'config' | 'direct' | 'internal'>;

type ConfigOpKind = Exclude<
  OpKind,
  | 'create'
  | 'place-node'
  | 'create-component'
  | 'create-component-set'
  | 'create-instance'
  | 'group'
  | 'ungroup'
  | 'set-image-properties'
  | 'set-flex-layout'
  | 'set-flex-child'
  | 'create-variable-set'
  | 'create-variable'
  | 'set-private-plugin-data'
  | 'set-shared-plugin-data'
  | 'set-component-property'
  | 'remove'
>;

function isConfigOpKind(op: OpKind): op is ConfigOpKind {
  return OPERATION_ROUTE_KINDS[op] === 'config';
}

const CONFIG_OPERATION_FACTORIES = {
  'set-fills': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-fills', ref, value: value as Paint[] }),
  'set-strokes': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-strokes', ref, value: value as Stroke[] }),
  'set-effects': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-effects', ref, value: value as Effect[] }),
  'set-text': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-text', ref, characters: value as string }),
  'set-corner': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-corner', ref, value: value as CornerRadius }),
  'set-constraints': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-constraints', ref, value: value as Constraints }),
  'set-layout-grids': (ref: NodeId, value: unknown): Operation => ({ kind: 'set-layout-grids', ref, value: value as LayoutGrid[] }),
  'set-scalar': (ref: NodeId, value: unknown, field: string): Operation => ({
    kind: 'set-scalar',
    ref,
    prop: field,
    value: value as number | string | boolean,
  }),
} satisfies Record<ConfigOpKind, (ref: NodeId, value: unknown, field: string) => Operation>;

/** Thrown when a create-config / staged field can't be mapped to an operation — never silent. */
export class InvalidConfigFieldError extends Error {
  // Explicit field (not a parameter property) so the file stays erasable-syntax
  // clean for apps that consume the SDK as SOURCE (`erasableSyntaxOnly`).
  readonly field: string;
  constructor(field: string, reason: string) {
    super(`invalid write-surface field "${field}": ${reason}`);
    this.field = field;
    this.name = 'InvalidConfigFieldError';
  }
}

/**
 * The SINGLE field → `Operation` routing point, shared by `configToOps` (create
 * path), the recorder's staged setter (post-create tweaks), AND the backend
 * engine's create-config recursion. Lives in `ir/` — the neutral core — so the
 * host-agnostic backend engine can reach it without importing the (frontend)
 * create-config machinery.
 *
 * The `Operation` KIND is read from the field's capability-descriptor row (`op`),
 * never a parallel field→op map. A field with no operation descriptor row, or a
 * direct-only operation that cannot be staged as create config, throws rather
 * than disappearing silently.
 */
export function routeSetOp(field: string, ref: NodeId, value: unknown): Operation {
  const descriptor = descriptorForConfigField(field);
  if (!descriptor || descriptor.route !== 'operation') {
    throw new InvalidConfigFieldError(field, 'no operation capability descriptor row maps it');
  }
  const op = descriptor.op;
  if (!isConfigOpKind(op)) {
    throw new InvalidConfigFieldError(field, `op "${op}" is not a create-config operation`);
  }
  return CONFIG_OPERATION_FACTORIES[op](ref, value, field);
}

/**
 * Build a `set-component-property` op. UNLIKE {@link routeSetOp}, this is NOT
 * field-driven: component/variant properties have no create-config `configField`
 * row, so they can't be routed by field name. The façade's `setProperties` /
 * `setVariantProperty` (via the recorder's `setComponentProperty` handle method)
 * constructs the op through this ONE factory, keeping op literals out of the
 * recorder — the same single-op-construction discipline `routeSetOp` gives the
 * field path.
 */
export function componentPropertyOp(ref: NodeId, defId: string, value: string | boolean): Operation {
  return { kind: 'set-component-property', ref, defId, value };
}

export function privatePluginDataOp(ref: NodeId, key: string, value: string): Operation {
  return { kind: 'set-private-plugin-data', ref, key, value };
}

export function sharedPluginDataOp(ref: NodeId, namespace: string, key: string, value: string): Operation {
  return { kind: 'set-shared-plugin-data', ref, namespace, key, value };
}

export function placeNodeOp(ref: NodeId, parent: NodeId | null, index?: number): Operation {
  return { kind: 'place-node', ref, parent, ...(index === undefined ? {} : { index }) };
}

export function removeNodeOp(ref: NodeId): Operation {
  return { kind: 'remove', ref };
}

export function groupNodesOp(
  ref: NodeId,
  nodes: readonly NodeId[],
  parent: NodeId | null,
  index?: number,
): Operation {
  return { kind: 'group', ref, nodes, parent, ...(index === undefined ? {} : { index }) };
}

export function ungroupNodeOp(ref: NodeId): Operation {
  return { kind: 'ungroup', ref };
}

export function createComponentOp(ref: NodeId, config: Record<string, unknown>): Operation {
  return { kind: 'create-component', ref, config };
}

export function createComponentSetOp(
  ref: NodeId,
  variants: readonly NodeId[],
  parent: NodeId | null,
  index?: number,
): Operation {
  return { kind: 'create-component-set', ref, variants, parent, ...(index === undefined ? {} : { index }) };
}

export function createInstanceOp(ref: NodeId, component: NodeId, config: Record<string, unknown>): Operation {
  return { kind: 'create-instance', ref, component, config };
}
