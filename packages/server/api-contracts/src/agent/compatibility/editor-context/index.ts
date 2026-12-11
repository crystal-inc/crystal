import { AgentEditorContextV1Schema } from './v1';

/**
 * Upgrades an editor context a 1.0.0 client sent, or a journal saved, to the
 * current shape: its `space` is dropped. Anything else is returned unchanged
 * for the current schema to judge.
 */
export function upgradeAgentEditorContext(value: unknown): unknown {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('space' in value) ||
    !AgentEditorContextV1Schema.safeParse(value).success
  )
    return value;
  const { space: _space, ...current } = value as Record<string, unknown>;
  return current;
}
