import { useSceneStore } from '@/features/editor/core/stores/scene';
import { DEFAULT_LAYOUT_CONFIG, type LayoutConfig } from '@repo/engine/layout';

/**
 * Writes a LayoutConfig onto a frame, filling missing fields from
 * DEFAULT_LAYOUT_CONFIG. Counterpart to `removeAutoLayoutFromFrame`.
 *
 * Consumers:
 * - property panel "Add auto layout" button (via useAutoLayout hook)
 * - Shift+A toggle when the frame has no layout yet
 * - Shift+A wrap for primitive / multi-selection (overrides carry inferred
 *   mode/gap/cross-align from the selection's spatial arrangement)
 */
export function addAutoLayoutToFrame(
  frameId: string,
  overrides?: Partial<LayoutConfig>,
): void {
  useSceneStore
    .getState()
    .updateComponent(frameId, 'children', {
      layout: { ...DEFAULT_LAYOUT_CONFIG, ...overrides },
    });
}
