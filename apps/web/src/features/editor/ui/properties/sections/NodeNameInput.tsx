import { useSceneStore } from '@/features/editor/scene/stores/scene';

export function NodeNameInput({ nodeId }: { nodeId: string }) {
  const nodeName = useSceneStore((s) => s.getNode(nodeId)?.name);
  const updateNode = useSceneStore((s) => s.updateNode);
  if (nodeName == null) return null;

  return (
    <div
      className="px-3 pt-3 pb-2"
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <input
        type="text"
        value={nodeName}
        onChange={(e) => updateNode(nodeId, { name: e.target.value })}
        className="w-full h-8 text-[13px] font-medium text-foreground rounded px-3 border-none focus:outline-none focus:ring-1 focus:ring-primary"
        style={{ background: 'var(--panel-input-bg)' }}
      />
    </div>
  );
}
