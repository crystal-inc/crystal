import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';
import FrameRenderer from './FrameRenderer';

interface NodeRendererProps {
  nodeId: string;
}

const NodeRenderer = ({ nodeId }: NodeRendererProps) => {
  const node = useSceneStore((state) => state.nodes.get(nodeId));
  const isSelected = useSelectionStore((state) => state.selectedIds.has(nodeId));

  if (!node || !node.visible) return null;

  const childElements = node.childrenIds.map((childId) => (
    <NodeRenderer key={childId} nodeId={childId} />
  ));

  switch (node.type) {
    case 'frame':
      return (
        <FrameRenderer node={node} isSelected={isSelected}>
          {childElements}
        </FrameRenderer>
      );
    // Future: case 'rect', case 'ellipse', case 'text', etc.
    default:
      return null;
  }
};

export default NodeRenderer;
