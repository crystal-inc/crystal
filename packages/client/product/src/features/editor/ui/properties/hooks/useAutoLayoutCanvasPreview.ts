import { useMountEffect } from '@repo/shared/react';
import type { AutoLayoutSizingPreview } from '@repo/renderer';
import { getCurrentCanvasEngine } from '@/features/editor/core/engine/currentCanvasEngine';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

type PreviewOption = AutoLayoutSizingPreview extends infer P
  ? P extends AutoLayoutSizingPreview
    ? Omit<P, 'target'>
    : never
  : never;

export function useAutoLayoutCanvasPreview(selection: PropertyPanelSelection) {
  const clear = () =>
    getCurrentCanvasEngine()?.autoLayoutPreview?.clearPreview();
  useMountEffect(() => clear);
  return {
    clear,
    show: (preview: PreviewOption) => {
      if (selection.nodes.length !== 1) return;
      const target = selection.targets[0]?.target;
      if (!target) return;
      getCurrentCanvasEngine()?.autoLayoutPreview?.setPreview({
        ...preview,
        target,
      });
    },
  };
}
