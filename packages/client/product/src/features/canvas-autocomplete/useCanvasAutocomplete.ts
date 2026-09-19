import { useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import type { Affine2D } from '@repo/engine/geometry';
import { useViewport } from '@/features/editor/core/hooks/useViewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { installCanvasAutocomplete } from './editorRuntime';
import type { CanvasAutocompleteSnapshot } from './controller';

const INITIAL: CanvasAutocompleteSnapshot = {
  mode: 'off',
  status: 'off',
  suggestion: null,
  suggestions: [],
  decision: null,
  continuing: false,
};
const subscribeNone = () => () => {};
const initialSnapshot = () => INITIAL;

export function useCanvasAutocomplete(doc: WorkspaceDoc) {
  const [runtime, setRuntime] = useState<ReturnType<
    typeof installCanvasAutocomplete
  > | null>(null);
  useMountEffect(() => {
    const mounted = installCanvasAutocomplete(doc);
    setRuntime(mounted);
    return mounted.dispose;
  });
  const state = useSyncExternalStore(
    runtime?.subscribe ?? subscribeNone,
    runtime?.getSnapshot ?? initialSnapshot,
  );
  const viewport = useViewport();
  const visible = useCanvasViewportSizeStore((state) => state.visible);
  const width = useCanvasViewportSizeStore((state) => state.width);
  const height = useCanvasViewportSizeStore((state) => state.height);
  const clip =
    visible.width && visible.height ? visible : { x: 0, y: 0, width, height };
  const outlines = new Map<
    string,
    { width: number; height: number; radius: number; world: Affine2D }
  >();
  for (const suggestion of state.suggestions) {
    if (suggestion.kind === 'insert') continue;
    for (const node of suggestion.targets) {
      const outline = outlines.get(node.id) ?? {
        width: node.values.width ?? 0,
        height: node.values.height ?? 0,
        radius: node.values.cornerRadius ?? 0,
        world: { ...node.world },
      };
      if (suggestion.kind === 'style') {
        outlines.set(node.id, outline);
        continue;
      }
      if (suggestion.property === 'width') outline.width = suggestion.after;
      if (suggestion.property === 'height') outline.height = suggestion.after;
      if (suggestion.property === 'cornerRadius')
        outline.radius = suggestion.after;
      if (suggestion.previewWorld && ['x', 'y'].includes(suggestion.property)) {
        outline.world = {
          ...outline.world,
          tx: outline.world.tx + suggestion.previewWorld.tx - node.world.tx,
          ty: outline.world.ty + suggestion.previewWorld.ty - node.world.ty,
        };
      }
      outlines.set(node.id, outline);
    }
  }
  const contours = [...outlines].map(
    ([id, { width: w, height: h, radius, world }]) => {
      const scale = viewport.scale;
      return {
        id,
        width: w,
        height: h,
        radius: Math.max(0, Math.min(radius, w / 2, h / 2)),
        transform: `matrix(${world.a * scale} ${world.b * scale} ${world.c * scale} ${world.d * scale} ${world.tx * scale + viewport.x - clip.x} ${world.ty * scale + viewport.y - clip.y})`,
      };
    },
  );
  return { state, runtime, clip, contours };
}
