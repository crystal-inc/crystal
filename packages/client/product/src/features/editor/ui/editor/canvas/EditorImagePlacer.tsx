import { useImagePlacementWorkflow } from '@/features/editor/core/hooks/useImagePlacementWorkflow';
import { CREATION_CURSOR } from '@repo/renderer/cursors';

/** Canvas placement rendering; file preparation and insertion remain domain-owned. */
export function EditorImagePlacer() {
  const {
    state: { pendingDrop },
    actions: {
      placementPointerDown,
      placementPointerMove,
      placementPointerCancel,
      placeNodeOnClick,
    },
  } = useImagePlacementWorkflow();
  if (!pendingDrop) return null;
  return (
    <button
      type='button'
      aria-label='Place image on canvas'
      className='absolute inset-0 z-40 bg-transparent'
      style={{ cursor: CREATION_CURSOR }}
      onPointerDown={(event) => placementPointerDown(event.nativeEvent)}
      onPointerMove={(event) => placementPointerMove(event.nativeEvent)}
      onPointerCancel={placementPointerCancel}
      onClick={(event) => placeNodeOnClick(event.nativeEvent)}
    />
  );
}
