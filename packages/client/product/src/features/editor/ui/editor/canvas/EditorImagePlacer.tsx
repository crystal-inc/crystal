import { useImagePlacementWorkflow } from '@/features/editor/core/hooks/useImagePlacementWorkflow';

/** Canvas placement rendering; file preparation and insertion remain domain-owned. */
export function EditorImagePlacer() {
  const {
    state: { pendingDrop, isMain },
    actions: {
      placementPointerDown,
      placementPointerMove,
      placementPointerCancel,
      placeNodeOnClick,
    },
  } = useImagePlacementWorkflow();
  return (
    <>
      {pendingDrop && (
        <>
          <button
            type='button'
            aria-label='Place image on canvas'
            className='absolute inset-0 z-40 bg-transparent'
            style={{ cursor: 'crosshair' }}
            onPointerDown={(event) => placementPointerDown(event.nativeEvent)}
            onPointerMove={(event) => placementPointerMove(event.nativeEvent)}
            onPointerCancel={placementPointerCancel}
            onClick={(event) => placeNodeOnClick(event.nativeEvent)}
          />
          {isMain ? (
            <div className='fixed bottom-20 left-1/2 -translate-x-1/2 z-50 pointer-events-none'>
              <div
                className='px-3 py-1.5 rounded-lg text-section-label text-foreground whitespace-nowrap'
                style={{
                  background: 'var(--panel-bg)',
                  border: '0.5px solid var(--panel-border)',
                }}
              >
                Click where you want to place · Escape to cancel
              </div>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
