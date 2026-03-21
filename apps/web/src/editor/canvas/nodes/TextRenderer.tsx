import { Group, Text } from 'react-konva';
import type { TextNode } from '@/types/nodes';

interface TextRendererProps {
  node: TextNode;
}

const TextRenderer = ({ node }: TextRendererProps) => {
  const { properties } = node;

  return (
    <Group
      name={`node-${node.id}`}
      x={node.x}
      y={node.y}
      rotation={node.rotation}
      opacity={node.opacity}
      visible={node.visible}
    >
      <Text
        text={properties.content}
        fontSize={properties.fontSize}
        fontFamily={properties.fontFamily}
        fontStyle={properties.fontWeight !== 400 ? `${properties.fontWeight}` : undefined}
        align={properties.textAlign}
        verticalAlign={properties.verticalAlign}
        width={node.width > 0 ? node.width : undefined}
        height={node.height > 0 ? node.height : undefined}
        fill="#000000"
        lineHeight={properties.lineHeight === 'auto' ? undefined : properties.lineHeight}
      />
    </Group>
  );
};

export default TextRenderer;
