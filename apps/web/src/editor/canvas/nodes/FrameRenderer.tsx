import { Group, Rect, Text as KonvaText } from 'react-konva';
import type { FrameNode } from '@/types/nodes';
import { useSelectionStore } from '@/store/selection';
import { useThemeColor } from '@/hooks/useThemeColor';

interface FrameRendererProps {
  node: FrameNode;
  nodeId: string;
  children?: React.ReactNode;
}

const FrameRenderer = ({ node, nodeId, children }: FrameRendererProps) => {
  const isSelected = useSelectionStore((state) => state.selectedIds.has(nodeId));
  const { styles, properties } = node;
  const activeFill = styles.fills.find((f) => f.visible);
  const activeStroke = styles.strokes.find((s) => s.visible);

  const themeColor = useThemeColor();

  const labelColor = isSelected
    ? themeColor('--primary')
    : themeColor('--foreground-muted');

  return (
    <Group
      name={`node-${node.id}`}
      x={node.x}
      y={node.y}
      rotation={node.rotation}
      opacity={node.opacity}
      visible={node.visible}
      clipFunc={
        properties.clipContent
          ? (ctx) => {
              ctx.rect(0, 0, node.width, node.height);
            }
          : undefined
      }
    >
      {/* Frame name label */}
      <KonvaText
        text={node.name}
        x={0}
        y={-20}
        fontSize={11}
        fill={labelColor}
        listening={false}
      />

      {/* Frame background */}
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

      {/* Children rendered inside frame */}
      {children}
    </Group>
  );
};

export default FrameRenderer;
