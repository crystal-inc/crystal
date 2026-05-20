import { useRef, useState, useMemo, type ReactNode } from 'react';
import { createEngine } from '@/features/editor/core/engine/setupEngine';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';
import { useMountEffect } from '@repo/shared/react';
import { getSharedInterFontResolver } from '@/features/editor/core/svg/fontResolver';

/** PixiJS canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  useMountEffect(() => {
    loadGoogleFont('Inter', [100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });

  useMountEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const engine = createEngine();
    const provider = createStateProvider();

    engine.init(container, provider, presenceProvider, { fontResolver: getSharedInterFontResolver() }).then(() => {
      if (cancelled) {
        engine.destroy();
      }
    }).catch((err) => {
      if (!cancelled) console.error('CanvasEngine init failed:', err);
    });

    return () => {
      cancelled = true;
      engine.destroy();
    };
  });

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

  const value: CanvasContextValue = useMemo(() => ({
    state: { isDraggingImage },
    actions: {},
    meta: {},
  }), [isDraggingImage]);

  return (
    <CanvasContext value={value}>
      <div
        ref={containerRef}
        className="absolute inset-0"
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {children}
      </div>
    </CanvasContext>
  );
}
