import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import { useRef, useState } from 'react';
import { Component } from '@repo/ui-kit/icons';
import {
  getNodeDefaultsDefinition,
  hasComponent,
  type NodeId,
  type NodeType,
} from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useNodeLocation } from '@/features/editor/core/hooks';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  componentInstanceCount,
  removeComponent,
} from '@/features/editor/core/operations/component-nodes/removeComponent';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { PanelToggleButton } from '../components/PanelToggleButton';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { useEditSelection } from '../hooks/useEditSelection';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { InstanceOptionsMenu } from '../instance-menu';
import { PreviewSplitButton, canPreviewSelection } from './PreviewSplitButton';

/** Selected-node header: the node-type icon, the name with its location
 *  (page › ancestors) underneath, and the component actions. The name and the
 *  actions keep the section heading's sizes; the icon and the location are
 *  fitted to them. */
export function NodeNameInput({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const resolved = selection.targets[0];
  const nodeName = resolved?.node.name;
  // A layer inside an instance has no place in the graph of its own; it is
  // located by the instance that renders it.
  const rootInstance = resolved?.rootInstance;
  const parentLocation = useNodeLocation(
    rootInstance?.id ??
      (resolved?.target.kind === 'node' ? resolved.target.nodeId : undefined),
  );
  const location = [parentLocation, rootInstance?.name]
    .filter(Boolean)
    .join(' › ');
  const edit = useEditSelection(selection.targets);
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const graph = useSceneGraph();

  if (!resolved || nodeName == null) return null;

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  // Sticky at the top of the panel's scroller, on the panel's own surface, so
  // the selection's name and actions stay in view while its sections scroll.
  return (
    <div
      className='sticky top-0 z-10 flex shrink-0 items-center gap-2.5 px-3 pt-2 pb-2'
      style={{ background: 'var(--floating-bg)' }}
    >
      <NodeTypeIcon type={resolved.node.type} />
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
              className="relative w-full min-w-0 cursor-text text-left text-section-label font-medium leading-tight text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-foreground-muted/20 after:opacity-0 after:content-[''] hover:after:opacity-100 focus-visible:after:opacity-100"
            >
              <OverflowFadeText>{nodeName}</OverflowFadeText>
            </button>
          )}
        </PropertyDecisionBoundary>
        {location && (
          <OverflowFadeText className='text-caption text-app-label-muted'>
            {location}
          </OverflowFadeText>
        )}
      </div>

      {(resolved?.rootInstance ||
        resolved?.target.kind === 'node' ||
        canPreviewSelection(selection, graph)) && (
        <div className='flex shrink-0 items-center gap-1'>
          {resolved?.rootInstance && (
            <InstanceOptionsMenu targets={[resolved.target]} />
          )}
          <PreviewSplitButton selection={selection} />
          {resolved?.target.kind === 'node' && (
            <ComponentToggle
              nodeId={resolved.target.nodeId as NodeId}
              isComponent={
                hasComponent(resolved.node, 'componentSet') ||
                hasComponent(resolved.node, 'componentVariant')
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

function NodeTypeIcon({ type }: { type: NodeType }) {
  const Icon = NODE_TYPE_ICONS[type];
  if (!Icon) return null;

  return (
    <Tooltip label={getNodeDefaultsDefinition(type).name} size='compact'>
      <span role='img' className='flex shrink-0 text-app-label-muted'>
        <Icon size={20} aria-hidden='true' />
      </span>
    </Tooltip>
  );
}

/**
 * Create a component from the selection, or — once the element is one —
 * remove it again. On (the component purple, glyph filled white) while the
 * element is a component; disabled while instances still render it.
 */
function ComponentToggle({
  nodeId,
  isComponent,
}: {
  nodeId: NodeId;
  isComponent: boolean;
}) {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const submit = useWorkspaceCommand();
  const sceneSelection = useSceneSelection();
  const ports = useCanvasPorts();
  const canvas = useOptionalCanvasSession();
  const instances =
    isComponent && graph
      ? (componentInstanceCount(doc, graph, nodeId) ?? 0)
      : 0;
  return (
    <PanelToggleButton
      active={isComponent}
      tone='component'
      label={isComponent ? 'Remove component' : 'Create component'}
      tooltipSize={isComponent ? 'compact' : 'default'}
      description={
        instances > 0
          ? `Remove component — first remove or detach its ${instances} instance${instances === 1 ? '' : 's'}`
          : undefined
      }
      disabled={instances > 0}
      icon={
        <Component size={14} fill={isComponent ? 'currentColor' : 'none'} />
      }
      onClick={() =>
        void (isComponent
          ? submit((context) => removeComponent({ nodeId }, context))
          : submit((context) =>
              createComponentFromSelection(
                context,
                sceneSelection,
                (targets) => {
                  if (
                    (!canvas || canvas.binding.isCurrent()) &&
                    ports.scene.getState().graph === (context?.graph ?? graph)
                  )
                    ports.selection.getState().setSelection(targets);
                },
              ),
            ))
      }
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
      className='w-full min-w-0 bg-transparent border-none text-section-label font-medium leading-tight text-foreground focus:outline-none'
    />
  );
}
