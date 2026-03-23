import { useEffect, useRef, useState } from 'react';
import { CanvasEngine } from './CanvasEngine';
import { DropOverlay } from './components/DropOverlay';
import { ImagePlacer } from './components/ImagePlacer';

export function CanvasRoot() {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const dragDepth = useRef(0);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const engine = new CanvasEngine();

    engine.init(container).then(() => {
      if (cancelled) {
        engine.destroy();
        return;
      }
      engineRef.current = engine;
    }).catch((err) => {
      console.error('CanvasEngine init failed:', err);
    });

    return () => {
      cancelled = true;
      if (engineRef.current) {
        engineRef.current.destroy();
        engineRef.current = null;
      }
    };
  }, []);

  function hasImageFile(e: React.DragEvent) {
    return Array.from(e.dataTransfer.items).some((i) => i.type.startsWith('image/'));
  }

  function onDragEnter(e: React.DragEvent) {
    if (!hasImageFile(e)) return;
    dragDepth.current += 1;
    setIsDraggingImage(true);
  }

  function onDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDraggingImage(false);
  }

  function onDrop() {
    dragDepth.current = 0;
    setIsDraggingImage(false);
  }

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {isDraggingImage && <DropOverlay />}
      <ImagePlacer />
    </div>
  );
}
