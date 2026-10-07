import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useSceneSelection } from '@/features/editor/core/hooks/useSelection';
import { useRef, useState } from 'react';
import { Component } from '@repo/ui-kit/icons';
import type { NodeType } from '@repo/engine/nodes';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { useEditSelection } from '../hooks/useEditSelection';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { InstanceOptionsMenu } from '../instance-menu';
import { useTransform } from '../hooks/useTransform';
import { PropertyInput } from '../inputs';
import { valueOrFallback } from '@/features/editor/core/utils/mixed';

const COORDINATE_INPUT_CLASSNAME =
  'coordinate-input !h-5 !gap-0.5 !px-1 !text-caption cursor-text [&_input]:!text-left [&_input]:text-caption [&_input]:font-[350] [&_input]:text-foreground-subtle focus-within:[&_input]:text-foreground-secondary';

/** Selected-node header — a compact panel header with a leading 24×24 icon,
 *  name, coordinates, and a trailing create-component action. */
export function NodeNameInput({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const submit = useWorkspaceCommand();
  const sceneSelection = useSceneSelection();
  const resolved = selection.targets[0];
  const nodeName = resolved?.node.name;
  const nodeType = resolved?.node.type;
  const edit = useEditSelection(selection.targets);
  const { x, y, setX, setY, positionReadOnly, exists } = useTransform(
    selection.targets,
  );
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (nodeName == null) return null;

  const handleStartEdit = () => {
    setIsEditing(true);
    requestAnimationFrame(() => inputRef.current?.select());
  };

  return (
    <div className='flex shrink-0 items-center gap-3 px-3 py-2.5'>
      <ShapePreview type={nodeType} />

      <div
        className={`flex min-w-0 flex-1 flex-col gap-0 ${exists ? 'translate-y-0.5' : ''}`}
      >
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
              className="relative w-full min-w-0 cursor-text truncate text-left text-section-label font-medium leading-tight text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-foreground-muted/20 after:opacity-0 after:content-[''] hover:after:opacity-100 focus-visible:after:opacity-100"
            >
              {nodeName}
            </button>
          )}
        </PropertyDecisionBoundary>
        {exists && (
          <div className='-ml-1 -mt-0.5 flex min-w-0 items-center gap-1'>
            <PropertyDecisionBoundary
              availability={selection.property(PROPERTY_TARGET.transform.x)}
            >
              <PropertyInput
                nodeId={positionReadOnly ? undefined : selection.bindingNodeId}
                sceneTarget={resolved?.target}
                target={
                  positionReadOnly
                    ? undefined
                    : { kind: 'transform', field: 'x' }
                }
                label='X'
                showUnboundTokenPicker={false}
                invalidSourcePolicy='discard'
                value={valueOrFallback<number>(x, 0)}
                onChange={setX}
                readOnly={positionReadOnly}
                variant='inline'
                className={COORDINATE_INPUT_CLASSNAME}
              />
            </PropertyDecisionBoundary>
            <PropertyDecisionBoundary
              availability={selection.property(PROPERTY_TARGET.transform.y)}
            >
              <PropertyInput
                nodeId={positionReadOnly ? undefined : selection.bindingNodeId}
                sceneTarget={resolved?.target}
                target={
                  positionReadOnly
                    ? undefined
                    : { kind: 'transform', field: 'y' }
                }
                label='Y'
                showUnboundTokenPicker={false}
                invalidSourcePolicy='discard'
                value={valueOrFallback<number>(y, 0)}
                onChange={setY}
                readOnly={positionReadOnly}
                variant='inline'
                className={COORDINATE_INPUT_CLASSNAME}
              />
            </PropertyDecisionBoundary>
          </div>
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
              onClick={() =>
                void submit((context) =>
                  createComponentFromSelection(context, sceneSelection),
                )
              }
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
      className='min-w-0 bg-transparent border-none text-section-label font-medium leading-tight text-foreground focus:outline-none'
    />
  );
}
