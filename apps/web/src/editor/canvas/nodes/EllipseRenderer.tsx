import { Group, Ellipse } from 'react-konva';
import type { EllipseNode } from '@/types/nodes';

interface EllipseRendererProps {
  node: EllipseNode;
}

const EllipseRenderer = ({ node }: EllipseRendererProps) => {
  const { styles } = node;
  const activeFill = styles.fills.find((f) => f.visible);
  const activeStroke = styles.strokes.find((s) => s.visible);

  return (
    <Group
      name={`node-${node.id}`}
      x={node.x}
      y={node.y}
      rotation={node.rotation}
      opacity={node.opacity}
      visible={node.visible}
    >
      <Ellipse
        x={node.width / 2}
        y={node.height / 2}
        radiusX={node.width / 2}
        radiusY={node.height / 2}
        fill={activeFill ? activeFill.color : undefined}
        fillEnabled={!!activeFill}
        opacity={activeFill?.opacity ?? 1}
        stroke={activeStroke ? activeStroke.color : undefined}
        strokeWidth={activeStroke?.width ?? 0}
        strokeEnabled={!!activeStroke}
      />
    </Group>
  );
};

export default EllipseRenderer;
