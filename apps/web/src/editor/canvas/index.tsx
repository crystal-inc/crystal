import { Stage, Layer } from 'react-konva';
import { useRef, useState, useEffect } from 'react';
import Background from './Background';

const Canvas = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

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
    <div ref={containerRef} className='relative w-full h-full'>
      <Background />
      <Stage width={size.width} height={size.height}>
        <Layer />
      </Stage>
    </div>
  );
};

export default Canvas;
