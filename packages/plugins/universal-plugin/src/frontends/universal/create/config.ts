import { type CornerRadius, type NodeId, type NodeKind, type Operation } from '../../../ir/operation';
import type { Paint } from '../../../paint';
import type { Stroke } from '../../../stroke';
import type { Effect } from '../../../effect';
import { configFields } from '../../../capabilities/descriptor';
import { InvalidConfigFieldError } from '../../../ir/route';
import { DEFAULTS } from '../../../ir/createDefaults';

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
  /** Full plain-text replacement; structured ranges are reported as a typed degrade. */
  characters?: string;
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
  // Pairs, then one `Object.fromEntries`: the second loop's keys are the
  // CALLER's, and this runs BEFORE `configToOps` checks them against the
  // allowlist, so a config carrying `__proto__` would set this accumulator's
  // prototype before anything had a chance to refuse it. Later pairs win, which
  // is the same precedence the two assignments had.
  const resolved: [string, unknown][] = Object.entries(DEFAULTS[kind]);
  for (const [field, value] of Object.entries(cfg as Record<string, unknown>)) {
    if (value !== undefined) resolved.push([field, value]);
  }
  return Object.fromEntries(resolved);
}

/**
 * PURE: turn a create config into one self-contained `create{config}` op.
 * The backend routes every resolved field through the descriptor SSOT while
 * applying that op, so emitting granular `set-*` twins here would write every
 * user-provided field twice. An unknown field (no descriptor row) still throws
 * before the op stream is returned.
 */
export function configToOps<K extends NodeKind>(
  kind: K,
  ref: NodeId,
  cfg: CreateConfigFor<K>,
): Operation[] {
  const config = resolveCreateConfig(kind, cfg);
  const valid = configFields();
  for (const [field, value] of Object.entries(cfg as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (!valid.has(field)) {
      throw new InvalidConfigFieldError(field, `not a create-config field for kind "${kind}"`);
    }
  }
  return [{ kind: 'create', ref, nodeKind: kind, config }];
}
