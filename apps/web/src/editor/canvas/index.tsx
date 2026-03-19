import { Stage, Layer } from 'react-konva';
import { useRef, useState, useEffect } from 'react';
import Konva from 'konva';
import Background from './Background';
import { useCanvasNavigation } from './hooks/useCanvasNavigation';
import { useViewportStore } from '@/store/viewport';

const Canvas = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { x, y, scale } = useViewportStore();

  useCanvasNavigation(stageRef);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className='w-full h-full'>
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
      >
        <Background />
        <Layer x={x} y={y} scaleX={scale} scaleY={scale}>
          {/* future: user objects */}
        </Layer>
      </Stage>
    </div>
  );
};

export default Canvas;
