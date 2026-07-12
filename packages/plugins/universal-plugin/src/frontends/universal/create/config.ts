import { type CornerRadius, type NodeId, type NodeKind, type Operation } from '../../../ir/operation';
import type { Paint } from '../../../paint';
import type { Stroke } from '../../../stroke';
import type { Effect } from '../../../effect';
import { configFields } from '../../../capabilities/descriptor';
import { InvalidConfigFieldError, routeSetOp } from '../../../ir/route';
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
  effects?: Effect[];
  cornerRadius?: CornerRadius;
}
export interface EllipseConfig extends BaseConfig {
  fills?: Paint[];
  strokes?: Stroke[];
  effects?: Effect[];
}
export interface FrameConfig extends BaseConfig {
  fills?: Paint[];
  strokes?: Stroke[];
  effects?: Effect[];
  cornerRadius?: CornerRadius;
  clipContent?: boolean;
}
export interface TextConfig extends BaseConfig {
  // NO `characters` here: no host adapter implements a text-content WRITE on
  // create (or set) — a set-scalar "characters" throws Unavailable on figma /
  // glaze / penpot alike. `text.characters` is a READ-ONLY getter capability
  // (rich read), so it is deliberately NOT a create-config field; advertising it
  // would be a write path that always throws. Created text nodes start empty.
  fills?: Paint[];
}
export interface LineConfig extends BaseConfig {
  strokes?: Stroke[];
  effects?: Effect[];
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
