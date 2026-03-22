import { useEffect, useRef } from 'react';
import { CanvasEngine } from './CanvasEngine';
import { useThemeColor } from '../../hooks/useThemeColor';

export function CanvasRoot() {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);

  // useThemeColor() returns a getter function, not a value
  const getColor = useThemeColor();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new CanvasEngine();
    engineRef.current = engine;

    engine.init(
      container,
      () => getColor('--canvas-dot'),
      () => getColor('--canvas-bg'),
    );

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  return <div ref={containerRef} className="absolute inset-0" />;
}
