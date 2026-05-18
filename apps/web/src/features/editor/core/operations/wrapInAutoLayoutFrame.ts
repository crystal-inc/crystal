import type { OperationResult, WrapInAutoLayoutFrameInput } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { wrapInContainer } from './wrapInContainer';
import { addAutoLayoutToFrame } from './addAutoLayoutToFrame';

/**
 * Canonical wrapInAutoLayoutFrame — typed input, OperationResult envelope.
 * Composition of wrapInContainer + addAutoLayoutToFrame. Wraps the given
 * nodes in a new frame and applies auto-layout to it in one logical step.
 * Used by:
 * - Shift+A on a primitive or multi-selection (via toggleAutoLayoutFromSelection)
 * - AI bridge — single op for "make these nodes an auto-layout frame"
 *
 * Caller-supplied `config` overrides defaults; omit for plain auto-layout.
 */
export async function wrapInAutoLayoutFrame(
  input: WrapInAutoLayoutFrameInput,
): Promise<OperationResult<{ frameId: NodeId }>> {
  const wrap = await wrapInContainer({ nodeIds: input.nodeIds, type: 'frame' });
  if (!wrap.ok) return { ok: false, error: wrap.error! };
  const layout = await addAutoLayoutToFrame({ frameId: wrap.data!.containerId, config: input.config });
  if (!layout.ok) return { ok: false, error: layout.error! };
  return { ok: true, data: { frameId: wrap.data!.containerId } };
}
