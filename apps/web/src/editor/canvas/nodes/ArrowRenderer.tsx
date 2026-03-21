import { Group, Arrow } from 'react-konva';
import type { ArrowNode } from '@/types/nodes';

interface ArrowRendererProps {
  node: ArrowNode;
}

const ArrowRenderer = ({ node }: ArrowRendererProps) => {
  const { styles, properties } = node;
  const activeStroke = styles.strokes.find((s) => s.visible);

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
      <Arrow
        points={flatPoints}
        stroke={activeStroke ? activeStroke.color : '#000000'}
        strokeWidth={activeStroke?.width ?? 1}
        opacity={activeStroke?.opacity ?? 1}
        fill={activeStroke ? activeStroke.color : '#000000'}
        pointerLength={10}
        pointerWidth={10}
        pointerAtBeginning={properties.startArrowhead !== 'none'}
        pointerAtEnding={properties.endArrowhead !== 'none'}
      />
    </Group>
  );
};

export default ArrowRenderer;
