import { useRef, useState } from 'react';
import { Component } from '@repo/ui-kit/icons';
import type { NodeType } from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { usePages } from '@/features/editor/core/hooks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';

/** Selected-node header — a compact panel header with a leading 24×24 icon,
 *  name, subtitle, and trailing action (gap-3 / px-3 / py-2.5 / bottom
 *  separator). Subtitle → the node's location (page › ancestor frames); right
 *  slot → a create-component action. */
export function NodeNameInput({ nodeId }: { nodeId: string }) {
  const nodeName = useSceneStore((s) => s.getNode(nodeId)?.name);
  const nodeType = useSceneStore((s) => s.getNode(nodeId)?.type);

  // Ancestor frames, top-down ("Hero › Card"). Returned as a string so the
  // selector re-renders only when the path text actually changes.
  const ancestorPath = useSceneStore((s) => {
    const g = s.graph;
    if (!g) return '';
    return g
      .getAncestors(nodeId)
      .map((a) => a.name)
      .reverse()
      .join(' › ');
  });
  const { pages, activePageId } = usePages();
  const pageName = pages.find((p) => p.id === activePageId)?.name ?? '';
  const location = [pageName, ancestorPath].filter(Boolean).join(' › ');

  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (nodeName == null) return null;

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  return (
    <div
      className='group flex shrink-0 items-center gap-3 px-3 py-2.5'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <ShapePreview type={nodeType} />

      <div className='flex min-w-0 flex-1 flex-col'>
        {isEditing ? (
          <NameInput
            inputRef={inputRef}
            name={nodeName}
            onCommit={(next) => {
              renameComponentNode({ nodeId, name: next }).catch(
                (err: unknown) => console.error('Failed to rename node', err),
              );
              setIsEditing(false);
            }}
          />
        ) : (
          <span
            onClick={handleStartEdit}
            className='cursor-text truncate text-section-label font-medium text-foreground group-hover:border-b group-hover:border-foreground-muted/20'
          >
            {nodeName}
          </span>
        )}
        {location && (
          <span className='truncate text-caption font-[350] text-foreground-subtle'>
            {location}
          </span>
        )}
      </div>

      <button
        type='button'
        onClick={() => void createComponentFromSelection()}
        aria-label='Create component'
        title='Create component'
        className='shrink-0 cursor-pointer text-editor-label-muted transition-colors hover:text-foreground-secondary'
      >
        <Component size={16} />
      </button>
    </div>
  );
}

/** 24×24 node-type icon (Square for rect, Circle for ellipse, …) with a
 *  thicker stroke, rendered with the editor's muted label token. */
function ShapePreview({ type }: { type: NodeType | undefined }) {
  const Icon = type ? NODE_TYPE_ICONS[type] : undefined;
  if (!Icon) return <div className='size-6 shrink-0' />;

  return (
    <Icon
      size={24}
      strokeWidth={2.5}
      className='shrink-0 text-editor-label-muted'
    />
  );
}

function NameInput({
  inputRef,
  name,
  onCommit,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  name: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit,
  });

  return (
    <input
      ref={inputRef}
      type='text'
      {...bindings}
      className='min-w-0 bg-transparent border-none text-section-label font-medium text-foreground focus:outline-none'
    />
  );
}
