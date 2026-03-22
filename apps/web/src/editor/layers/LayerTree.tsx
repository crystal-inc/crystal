import { useState, useCallback } from 'react';
import { useSceneStore } from '@/store/scene';
import LayerRow from './LayerRow';

export default function LayerTree() {
  const rootIds = useSceneStore((s) => s.rootIds);
  const nodes = useSceneStore((s) => s.nodes);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggleCollapse = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  if (rootIds.length === 0) {
    return (
      <div className="px-4 py-2">
        <span className="text-[11px] text-foreground-muted">No layers</span>
      </div>
    );
  }

  const renderNode = (nodeId: string, depth: number) => {
    const node = nodes.get(nodeId);
    if (!node) return null;

    const isCollapsed = collapsed.has(nodeId);

    return (
      <div key={nodeId}>
        <LayerRow
          node={node}
          depth={depth}
          isCollapsed={isCollapsed}
          onToggleCollapse={toggleCollapse}
        />
        {!isCollapsed && node.childrenIds.length > 0 && (
          <div>
            {node.childrenIds.toReversed().map((childId) => renderNode(childId, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-px">
      {rootIds.toReversed().map((id) => renderNode(id, 0))}
    </div>
  );
}
