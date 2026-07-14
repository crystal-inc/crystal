import { type CornerRadius, type NodeId, type Operation } from './operation';
import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import type { Effect } from '../effect';
import type { Constraints } from '../constraints';
import type { LayoutGrid } from '../layoutGrid';
import { descriptorForConfigField } from '../capabilities/descriptor';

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
 * never a parallel field→op map. A field with no descriptor row that maps it — or
 * a descriptor row whose `op` has no representable operation in this plan —
 * throws, never silent.
 */
export function routeSetOp(field: string, ref: NodeId, value: unknown): Operation {
  const op = descriptorForConfigField(field)?.op;
  switch (op) {
    case 'set-fills':
      return { kind: 'set-fills', ref, value: value as Paint[] };
    case 'set-strokes':
      return { kind: 'set-strokes', ref, value: value as Stroke[] };
    case 'set-effects':
      return { kind: 'set-effects', ref, value: value as Effect[] };
    case 'set-corner':
      return { kind: 'set-corner', ref, value: value as CornerRadius };
    case 'set-constraints':
      return { kind: 'set-constraints', ref, value: value as Constraints };
    case 'set-layout-grids':
      return { kind: 'set-layout-grids', ref, value: value as LayoutGrid[] };
    case 'set-scalar':
      return { kind: 'set-scalar', ref, prop: field, value: value as number | string | boolean };
    default:
      throw new InvalidConfigFieldError(
        field,
        op == null ? 'no capability descriptor row maps it' : `op "${op}" is not representable in this plan`,
      );
  }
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
