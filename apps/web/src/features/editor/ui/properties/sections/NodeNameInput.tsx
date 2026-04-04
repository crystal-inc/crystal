import { useRef, useState } from 'react';
import {
  Square,
  Circle,
  Type,
  Minus,
  ArrowRight,
  LayoutGrid,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSceneStore } from '@/features/editor/core/stores/scene';

const TYPE_ICONS: Record<string, LucideIcon> = {
  rect: Square,
  ellipse: Circle,
  text: Type,
  line: Minus,
  arrow: ArrowRight,
  frame: LayoutGrid,
};

export function NodeNameInput({ nodeId }: { nodeId: string }) {
  const nodeName = useSceneStore((s) => s.getNode(nodeId)?.name);
  const nodeType = useSceneStore((s) => s.getNode(nodeId)?.type);
  const updateNode = useSceneStore((s) => s.updateNode);

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  if (nodeName == null) return null;

  const Icon = nodeType ? TYPE_ICONS[nodeType] : undefined;

  const handleStartEdit = () => {
    setEditValue(nodeName);
    setIsEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.select();
    });
  };

  const handleCommit = () => {
    updateNode(nodeId, { name: editValue });
    setIsEditing(false);
  };

  const handleCancel = () => {
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleCommit();
    } else if (e.key === 'Escape') {
      handleCancel();
    }
  };

  return (
    <div
      className="group flex items-center gap-2 px-3 pt-3 pb-2"
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      {Icon && (
        <Icon size={14} className="text-foreground-muted shrink-0" />
      )}
      {isEditing ? (
        <input
          ref={inputRef}
          type="text"
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={handleCommit}
          onKeyDown={handleKeyDown}
          className="text-[13px] font-medium text-foreground bg-transparent border-none focus:outline-none flex-1 min-w-0"
        />
      ) : (
        <span
          onClick={handleStartEdit}
          className="text-[13px] font-medium text-foreground cursor-text truncate flex-1 group-hover:border-b group-hover:border-foreground-muted/20"
        >
          {nodeName}
        </span>
      )}
    </div>
  );
}
