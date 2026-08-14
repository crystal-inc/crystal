import { useRef, useState } from 'react';
import { Component } from '@repo/ui-kit/icons';
import type { NodeType } from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { usePages, useSceneWithVersion } from '@/features/editor/core/hooks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { useEditSelection } from '../hooks/useEditSelection';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { InstanceOptionsMenu } from '../instance-menu';

/** Selected-node header — a compact panel header with a leading 24×24 icon,
 *  name, subtitle, and trailing action. Subtitle → the node's location
 *  (page › ancestor frames); right slot → a create-component action. */
export function NodeNameInput({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const resolved = selection.targets[0];
  const nodeName = resolved?.node.name;
  const nodeType = resolved?.node.type;
  const sceneNodeId =
    resolved?.target.kind === 'node'
      ? resolved.target.nodeId
      : resolved?.target.instanceId;
  const edit = useEditSelection(selection.targets);
  const { getAncestors, getNode } = useSceneWithVersion();

  // Ancestor frames, top-down ("Hero › Card"). Returned as a string so the
  // selector re-renders only when the path text actually changes.
  const ancestorPath = sceneNodeId
    ? (() => {
        const ancestors = getAncestors(sceneNodeId)
          .map((a) => a.name)
          .reverse();
        if (resolved?.target.kind === 'instance-layer') {
          const rootName = getNode(sceneNodeId)?.name;
          if (rootName) ancestors.push(rootName);
        }
        return ancestors.join(' › ');
      })()
    : '';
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
    <div className='group flex shrink-0 items-center gap-3 px-3 py-2.5'>
      <ShapePreview type={nodeType} />

      <div className='flex min-w-0 flex-1 flex-col'>
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.name)}
        >
          {isEditing ? (
            <NameInput
              inputRef={inputRef}
              name={nodeName}
              onCommit={(next) => {
                edit('Rename node', ({ target }) =>
                  createSetPropertyIntent(target, PROPERTY_TARGET.name, next),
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
        </PropertyDecisionBoundary>
        {location && (
          <span className='truncate text-caption font-[350] text-foreground-subtle'>
            {location}
          </span>
        )}
      </div>

      {(resolved?.rootInstance || resolved?.target.kind === 'node') && (
        <div className='flex shrink-0 items-center gap-1'>
          {resolved?.rootInstance && (
            <InstanceOptionsMenu targets={[resolved.target]} />
          )}
          {resolved?.target.kind === 'node' && (
            <button
              type='button'
              onClick={() => void createComponentFromSelection()}
              aria-label='Create component'
              title='Create component'
              className='shrink-0 cursor-pointer text-editor-label-muted transition-colors hover:text-foreground-secondary'
            >
              <Component size={16} />
            </button>
          )}
        </div>
      )}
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
      aria-label='Node name'
      {...bindings}
      className='min-w-0 bg-transparent border-none text-section-label font-medium text-foreground focus:outline-none'
    />
  );
}
