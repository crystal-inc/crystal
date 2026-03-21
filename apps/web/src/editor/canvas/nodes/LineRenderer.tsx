import { Group, Line } from 'react-konva';
import type { LineNode } from '@/types/nodes';

interface LineRendererProps {
  node: LineNode;
}

const LineRenderer = ({ node }: LineRendererProps) => {
  const { styles, properties } = node;
  const activeStroke = styles.strokes.find((s) => s.visible);

  // Flatten [[x1,y1],[x2,y2]] to [x1,y1,x2,y2] for Konva
  const flatPoints = properties.points.flat();

  return (
    <Group
      name={`node-${node.id}`}
      x={node.x}
      y={node.y}
      rotation={node.rotation}
      opacity={node.opacity}
      visible={node.visible}
    >
      <Line
        points={flatPoints}
        stroke={activeStroke ? activeStroke.color : '#000000'}
        strokeWidth={activeStroke?.width ?? 1}
        opacity={activeStroke?.opacity ?? 1}
      />
    </Group>
  );
};

export default LineRenderer;
