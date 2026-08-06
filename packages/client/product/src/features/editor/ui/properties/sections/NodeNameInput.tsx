import { useRef, useState } from 'react';
import { Component } from '@repo/ui-kit/icons';
import type { NodeType } from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { usePages } from '@/features/editor/core/hooks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';

/** Selected-node header — a panel header with a leading icon, name, subtitle,
 *  and a trailing action (gap-4 / px-5 / py-6 / bottom separator). Icon slot →
 *  a 26×26 node-type icon whose thick stroke is painted with the brand
 *  gradient; subtitle → the node's location (page › ancestor frames); right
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
      className='group flex items-center gap-4 px-5 py-6 shrink-0'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <ShapePreview type={nodeType} />

      <div className='flex min-w-0 flex-1 flex-col'>
        {isEditing ? (
          <NameInput
            inputRef={inputRef}
            name={nodeName}
            onCommit={(next) => {
              renameComponentNode({ nodeId, name: next }).catch((err: unknown) =>
                console.error('Failed to rename node', err),
              );
              setIsEditing(false);
            }}
          />
        ) : (
          <button
            type='button'
            aria-label='Rename selected layer'
            onClick={handleStartEdit}
            className='max-w-full cursor-text truncate text-left text-section-label font-medium text-foreground group-hover:border-b group-hover:border-foreground-muted/20'
          >
            {nodeName}
          </button>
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
        className='shrink-0 cursor-pointer text-foreground-muted opacity-50 transition-opacity hover:opacity-100'
      >
        <Component size={16} />
      </button>
    </div>
  );
}

/** 26×26 node-type icon (Square for rect, Circle for ellipse, …) with a
 *  thicker stroke, rendered in a neutral gray. */
function ShapePreview({ type }: { type: NodeType | undefined }) {
  const Icon = type ? NODE_TYPE_ICONS[type] : undefined;
  if (!Icon) return <div className='h-[26px] w-[26px] shrink-0' />;

  return (
    <Icon size={26} strokeWidth={2.5} className='shrink-0 text-[#bfbfbf]' />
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
      aria-label='Node name'
      {...bindings}
      className='min-w-0 bg-transparent border-none text-section-label font-medium text-foreground focus:outline-none'
    />
  );
}
