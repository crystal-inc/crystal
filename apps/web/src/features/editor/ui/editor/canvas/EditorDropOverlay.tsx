import { useCanvasContext } from './CanvasContext';

/** Image drop overlay — shown when dragging an image file over canvas. Reads from CanvasContext. */
export function EditorDropOverlay() {
  const { state } = useCanvasContext();
  if (!state.isDraggingImage) return null;

  return (
    <div
      className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center"
      style={{ background: 'color-mix(in srgb, var(--primary) 8%, transparent)' }}
    >
      <div
        className="flex flex-col items-center gap-2 px-6 py-4 rounded-xl"
        style={{ background: 'color-mix(in srgb, var(--panel-bg) 90%, transparent)', backdropFilter: 'blur(8px)' }}
      >
        <span className="text-title font-medium text-foreground">Drop image</span>
      </div>
    </div>
  );
}
