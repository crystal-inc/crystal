import { useSceneStore } from '@/store/scene';
import ArrowRenderer from './ArrowRenderer';
import EllipseRenderer from './EllipseRenderer';
import FrameRenderer from './FrameRenderer';
import LineRenderer from './LineRenderer';
import RectRenderer from './RectRenderer';
import TextRenderer from './TextRenderer';

interface NodeRendererProps {
  nodeId: string;
}

const NodeRenderer = ({ nodeId }: NodeRendererProps) => {
  const node = useSceneStore((state) => state.nodes.get(nodeId));

  if (!node || !node.visible) return null;

  const childElements = node.childrenIds.map((childId) => (
    <NodeRenderer key={childId} nodeId={childId} />
  ));

  switch (node.type) {
    case 'frame':
      return (
        <FrameRenderer node={node} nodeId={nodeId}>
          {childElements}
        </FrameRenderer>
      );
    case 'rect':
      return <RectRenderer node={node} />;
    case 'ellipse':
      return <EllipseRenderer node={node} />;
    case 'text':
      return <TextRenderer node={node} />;
    case 'line':
      return <LineRenderer node={node} />;
    case 'arrow':
      return <ArrowRenderer node={node} />;
    default:
      return null;
  }
};

export default NodeRenderer;
