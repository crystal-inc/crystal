import { useEffect, useRef } from 'react';
import { CanvasEngine } from './CanvasEngine';

export function CanvasRoot() {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const engine = new CanvasEngine();

    engine.init(container).then(() => {
      if (cancelled) {
        // React strict mode unmounted before init finished — clean up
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

  return <div ref={containerRef} className="absolute inset-0" />;
}
