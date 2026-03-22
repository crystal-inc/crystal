import { Stage, Layer, Rect } from 'react-konva';
import { useRef, useState, useEffect } from 'react';
import Konva from 'konva';
import Background from './Background';
import NodeRenderer from './nodes/NodeRenderer';
import SelectionOverlay from './nodes/SelectionOverlay';
import CreationPreview from './nodes/CreationPreview';
import { useCanvasNavigation } from './hooks/useCanvasNavigation';
import { useElementCreation } from './hooks/useElementCreation';
import { useNodeInteraction } from './hooks/useNodeInteraction';
import { useCursorManager } from './hooks/useCursorManager';
import { useViewportStore } from '@/store/viewport';
import { useSceneStore } from '@/store/scene';
import { useThemeColor } from '@/hooks/useThemeColor';

const Canvas = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { x, y, scale } = useViewportStore();
  const rootIds = useSceneStore((state) => state.rootIds);

  useCursorManager(stageRef);
  useCanvasNavigation(stageRef);
  const { handleMouseDown: creationMouseDown, handleMouseMove: creationMouseMove, handleMouseUp: creationMouseUp, preview } = useElementCreation(stageRef);
  const nodeInteraction = useNodeInteraction(stageRef);
  const themeColor = useThemeColor();
  const primaryColor = themeColor('--primary');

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

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    creationMouseDown(e);
    nodeInteraction.handleMouseDown(e);
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    creationMouseMove(e);
    nodeInteraction.handleMouseMove(e);
  };

  const handleMouseUp = (e: Konva.KonvaEventObject<MouseEvent>) => {
    creationMouseUp(e);
    nodeInteraction.handleMouseUp();
  };

  return (
    <div ref={containerRef} className='min-w-0 flex-1 h-full'>
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      >
        <Background />
        <Layer x={x} y={y} scaleX={scale} scaleY={scale}>
          {rootIds.map((id) => (
            <NodeRenderer key={id} nodeId={id} />
          ))}
        </Layer>
        <Layer x={x} y={y} scaleX={scale} scaleY={scale}>
          <SelectionOverlay />
          {preview && <CreationPreview preview={preview} />}
          {nodeInteraction.marquee && (
            <Rect
              x={nodeInteraction.marquee.x}
              y={nodeInteraction.marquee.y}
              width={nodeInteraction.marquee.width}
              height={nodeInteraction.marquee.height}
              stroke={primaryColor}
              strokeWidth={1}
              fill={`${primaryColor}10`}
              listening={false}
            />
          )}
        </Layer>
      </Stage>
    </div>
  );
};

export default Canvas;
