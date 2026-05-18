import type { AutoLayoutInput, OperationResult } from '@repo/workspace/surface';
import type { LayoutConfig } from '@repo/engine/layout';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import { useSceneStore } from '@/features/editor/core/stores/scene';

/**
 * Canonical addAutoLayoutToFrame — explicit typed input, OperationResult envelope.
 * Writes a LayoutConfig onto a frame, filling missing fields from
 * DEFAULT_LAYOUT_CONFIG. Counterpart to `removeAutoLayoutFromFrame`.
 *
 * Consumers:
 * - property panel "Add auto layout" button (via useAutoLayout hook)
 * - Shift+A toggle when the frame has no layout yet (via toggleAutoLayoutFromSelection)
 * - Shift+A wrap for primitive / multi-selection (overrides carry inferred
 *   mode/gap/cross-align from the selection's spatial arrangement)
 * - AI bridge (via autoLayout.ts pass-through)
 */
export async function addAutoLayoutToFrame(input: AutoLayoutInput): Promise<OperationResult> {
  try {
    const overrides = input.config as Partial<LayoutConfig> | undefined;
    useSceneStore
      .getState()
      .updateComponent(input.frameId, 'children', {
        layout: { ...DEFAULT_LAYOUT_CONFIG, ...overrides },
      });
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'auto-layout-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}
