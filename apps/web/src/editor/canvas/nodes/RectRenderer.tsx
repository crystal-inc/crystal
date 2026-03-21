import { Group, Rect } from 'react-konva';
import type { RectNode } from '@/types/nodes';

interface RectRendererProps {
  node: RectNode;
}

const RectRenderer = ({ node }: RectRendererProps) => {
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
      <Rect
        width={node.width}
        height={node.height}
        fill={activeFill ? activeFill.color : undefined}
        fillEnabled={!!activeFill}
        opacity={activeFill?.opacity ?? 1}
        stroke={activeStroke ? activeStroke.color : undefined}
        strokeWidth={activeStroke?.width ?? 0}
        strokeEnabled={!!activeStroke}
        cornerRadius={styles.cornerRadius}
      />
    </Group>
  );
};

export default RectRenderer;
