import { type CornerRadius, type NodeId, type NodeKind, type Operation } from '../ir/operation';
import type { Paint } from '../paint';
import type { Stroke } from '../stroke';
import { configFields, descriptorForConfigField } from '../capabilities/descriptor';
import { DEFAULTS } from './defaults';

/** Properties every node kind accepts on create. */
export interface BaseConfig {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  name?: string;
  opacity?: number;
  visible?: boolean;
  locked?: boolean;
  blendMode?: string;
}

export interface RectConfig extends BaseConfig {
  fills?: Paint[];
  strokes?: Stroke[];
  cornerRadius?: CornerRadius;
}
export interface EllipseConfig extends BaseConfig {
  fills?: Paint[];
  strokes?: Stroke[];
}
export interface FrameConfig extends BaseConfig {
  fills?: Paint[];
  strokes?: Stroke[];
  cornerRadius?: CornerRadius;
  clipContent?: boolean;
}
export interface TextConfig extends BaseConfig {
  characters?: string;
  fills?: Paint[];
}
export interface LineConfig extends BaseConfig {
  strokes?: Stroke[];
}

export interface CreateConfigMap {
  rect: RectConfig;
  ellipse: EllipseConfig;
  frame: FrameConfig;
  text: TextConfig;
  line: LineConfig;
}

/** The create-config type for a given node kind. */
export type CreateConfigFor<K extends NodeKind> = CreateConfigMap[K];

/** Thrown when a create-config / staged field can't be mapped to an operation — never silent. */
export class InvalidConfigFieldError extends Error {
  constructor(
    readonly field: string,
    reason: string,
  ) {
    super(`invalid write-surface field "${field}": ${reason}`);
    this.name = 'InvalidConfigFieldError';
  }
}

/** Merge a user config over its type defaults — the payload a `create` op carries. */
export function resolveCreateConfig<K extends NodeKind>(
  kind: K,
  cfg: CreateConfigFor<K>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(DEFAULTS[kind])) resolved[field] = value;
  for (const [field, value] of Object.entries(cfg as Record<string, unknown>)) {
    if (value !== undefined) resolved[field] = value;
  }
  return resolved;
}

/**
 * The SINGLE field → `Operation` routing point, shared by `configToOps` (create
 * path) and the recorder's staged setter (post-create tweaks). The `Operation`
 * KIND is read from the field's capability-descriptor row (`op`), never a
 * parallel field→op map. A field with no descriptor row that maps it — or a
 * descriptor row whose `op` has no representable operation in this plan — throws,
 * never silent.
 */
export function routeSetOp(field: string, ref: NodeId, value: unknown): Operation {
  const op = descriptorForConfigField(field)?.op;
  switch (op) {
    case 'set-fills':
      return { kind: 'set-fills', ref, value: value as Paint[] };
    case 'set-strokes':
      return { kind: 'set-strokes', ref, value: value as Stroke[] };
    case 'set-corner':
      return { kind: 'set-corner', ref, value: value as CornerRadius };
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
 * PURE: turn a create config into `[create{config}, ...set-*]`. The `create` op
 * carries the fully-resolved config (defaults ⊕ overrides) so the stream is
 * self-contained; one `set-*` op is emitted per USER-PROVIDED field (defaults
 * are NOT duplicated as set ops), each routed via `routeSetOp` (the descriptor
 * SSOT). An unknown field (no descriptor row) throws.
 */
export function configToOps<K extends NodeKind>(
  kind: K,
  ref: NodeId,
  cfg: CreateConfigFor<K>,
): Operation[] {
  const config = resolveCreateConfig(kind, cfg);
  const ops: Operation[] = [{ kind: 'create', ref, nodeKind: kind, config }];
  const valid = configFields();
  for (const [field, value] of Object.entries(cfg as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (!valid.has(field)) {
      throw new InvalidConfigFieldError(field, `not a create-config field for kind "${kind}"`);
    }
    ops.push(routeSetOp(field, ref, value));
  }
  return ops;
}
