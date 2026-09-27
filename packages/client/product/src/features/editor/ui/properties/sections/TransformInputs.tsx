import { useAutoLayoutCanvasPreview } from '../hooks/useAutoLayoutCanvasPreview';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { RotateCw, FlipHorizontal2, FlipVertical2 } from '@repo/ui-kit/icons';
import type { FlexContainerSizing, FlexItemSizing } from '@repo/engine/layout';
import { getAutoLayoutConfigByType } from '@repo/engine/nodes';
import { useTransform } from '../hooks/useTransform';
import { useAutoLayout, useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { AutoLayoutModeSelector, AutoLayoutDetails } from './AutoLayoutSection';
import { Select, type SelectOption } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ConstraintsToggleButton } from './ConstraintsToggleButton';
import { ConstraintsSection } from './ConstraintsSection';
import { useConstraints } from '../hooks/useConstraints';
import type { ConstraintValue } from '@repo/engine/nodes';
import {
  MIXED,
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';
import {
  MixedValuesPopover,
  type MixedValueItem,
} from '../components/MixedValuesPopover';
import { getNodePanelPosition } from '../utils/nodePanelPosition';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';

const PANEL_VALUE_PRECISION = 1e10;

/** Stabilize affine floating-point noise before applying the panel's integer display. */
function roundPanelValue(value: number): number {
  const stable =
    Math.round(value * PANEL_VALUE_PRECISION) / PANEL_VALUE_PRECISION;
  return Math.round(stable);
}

/**
 * One-shot transform action button. Intentionally has NO active/toggled state.
 * For flip actions, flipH and flipV share the same canonical bit
 * (`flipHorizontal`) plus a rotation delta, so neither button can
 * stand-alone-represent "is currently flipped along this axis". Visual feedback
 * comes from the canvas + rotation field, not from the button.
 */
function TransformActionButton({
  onClick,
  title,
  icon,
}: {
  onClick: () => void;
  title: string;
  icon: ReactNode;
}): ReactNode {
  return (
    <button
      type='button'
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
      title={title}
      aria-label={title}
      className='flex h-7 min-w-0 flex-1 cursor-pointer items-center justify-center text-foreground-muted transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]'
    >
      {icon}
    </button>
  );
}

type SizingChoice = 'fixed' | 'hug' | 'fill';

const SIZING_LABEL: Record<SizingChoice, string> = {
  fixed: 'Fixed',
  hug: 'Hug',
  fill: 'Fill',
};

/** What W/H shows: a child's Fill wins, then the frame's own Hug, else Fixed. */
function sizingChoice(
  container: WithMixed<FlexContainerSizing> | undefined,
  item: WithMixed<FlexItemSizing> | undefined,
): WithMixed<SizingChoice> {
  if (isMixed(container) || isMixed(item)) return MIXED;
  if (item === 'fill') return 'fill';
  return container === 'hug' ? 'hug' : 'fixed';
}

const INLINE_INPUT = {
  variant: 'inline',
  className: 'min-w-0 gap-0 !px-0',
} as const;

/** Hug and Fill replace the number while idle, as Gap shows `Auto`. */
function sizingDisplay(choice: WithMixed<SizingChoice>): string | undefined {
  if (choice === 'hug') return 'Hug';
  if (choice === 'fill') return 'Fill';
  return undefined;
}

/** A W/H field, with the sizing-mode chevron at its right edge when it has one. */
function SizeField({
  select,
  children,
}: {
  select: ReactNode;
  children: ReactNode;
}): ReactNode {
  if (!select) return children;
  return (
    <InputRow className='min-w-0 gap-0'>
      <div className='min-w-0 flex-1'>{children}</div>
      {select}
    </InputRow>
  );
}

export function TransformInputs({
  selection,
  showPosition = true,
}: {
  selection: PropertyPanelSelection;
  showPosition?: boolean;
}) {
  const {
    x,
    y,
    width,
    height,
    rotation,
    isLineOrArrow,
    positionReadOnly,
    exists,
    setX,
    setY,
    setWidth,
    setHeight,
    widthEdit,
    heightEdit,
    setRotation,
    rotate90,
    toggleFlipHorizontal,
    toggleFlipVertical,
  } = useTransform(selection.targets);
  const {
    layout,
    clipContent,
    setClipContent,
    setWidthSizing,
    setHeightSizing,
  } = useAutoLayout(selection.targets);
  const child = useLayoutChild(selection.targets);
  // Constraints are rarely changed, so they hide behind a toggle beside W/H.
  // `canConstrain` gates the toggle; the open-state is LOCAL because both the
  // toggle AND the revealed section live here — nothing to lift or prop-drill.
  const {
    canConstrain,
    horizontal: hRaw,
    vertical: vRaw,
  } = useConstraints(selection.targets);
  const constraintH = isMixed(hRaw)
    ? undefined
    : (hRaw as ConstraintValue | undefined);
  const constraintV = isMixed(vRaw)
    ? undefined
    : (vRaw as ConstraintValue | undefined);
  const [constraintsOpen, setConstraintsOpen] = useState(false);
  const clipContentInputId = useId();
  const preview = useAutoLayoutCanvasPreview(selection);
  const firstId = selection.bindingNodeId;
  const singleSceneTarget =
    selection.targets.length === 1 ? selection.targets[0]?.target : undefined;
  const { nodes } = selection;

  // Per-node value lists for the Mixed popover. Only built when ids.length > 1
  // and the field is MIXED — empty array when not needed.
  const mixedItems = useMemo(() => {
    if (selection.targets.length < 2) return null;
    const make = (
      display: (n: (typeof nodes)[number]) => ReactNode,
    ): MixedValueItem[] =>
      nodes.map((n) => ({ id: n.id, name: n.name, display: display(n) }));
    return {
      x: make((n) => roundPanelValue(getNodePanelPosition(n).x)),
      y: make((n) => roundPanelValue(getNodePanelPosition(n).y)),
      width: make((n) => roundPanelValue(n.components.transform.width)),
      height: make((n) => roundPanelValue(n.components.transform.height)),
      rotation: make(
        (n) => `${roundPanelValue(n.components.transform.rotation)}°`,
      ),
    };
  }, [nodes, selection.targets.length]);
  const popover = (kind: keyof NonNullable<typeof mixedItems>) =>
    mixedItems ? <MixedValuesPopover items={mixedItems[kind]} /> : undefined;
  const firstNodeType = nodes[0]?.type;
  if (!exists) return null;

  const supportsAutoLayout = firstNodeType
    ? getAutoLayoutConfigByType(firstNodeType).hosts
    : false;

  const sizingField = (
    axis: 'horizontal' | 'vertical',
  ): { current: WithMixed<SizingChoice>; select: ReactNode } => {
    const horizontal = axis === 'horizontal';
    const containerSizing = layout
      ? horizontal
        ? layout.widthSizing
        : layout.heightSizing
      : undefined;
    const itemSizing = child.isInsideAutoLayout
      ? horizontal
        ? child.values!.widthSizing
        : child.values!.heightSizing
      : undefined;
    const fillUnavailable = horizontal
      ? child.widthFillUnavailable
      : child.heightFillUnavailable;
    const choices: SizingChoice[] = [
      'fixed',
      ...(layout ? (['hug'] as const) : []),
      // Fill needs a place in the flow; an absolute child has none.
      ...(child.isInsideAutoLayout &&
      child.values!.participation === 'flow' &&
      !fillUnavailable
        ? (['fill'] as const)
        : []),
    ];
    const current = sizingChoice(containerSizing, itemSizing);
    const options: SelectOption[] = choices.map((value) => ({
      value,
      label: SIZING_LABEL[value],
    }));
    const apply = (next: SizingChoice) => {
      if (child.isInsideAutoLayout) {
        // A child that hugs is its own frame hugging; Fill lives on the item.
        const item: FlexItemSizing = next;
        if (itemSizing !== item)
          (horizontal ? child.setWidthSizing : child.setHeightSizing)(item);
      }
      if (layout && next !== 'fill' && containerSizing !== next)
        (horizontal ? setWidthSizing : setHeightSizing)(next);
    };
    const showPreview = (next: SizingChoice) =>
      preview.show(
        next === 'fill' || !layout
          ? { kind: 'child-sizing', axis, value: next }
          : { kind: 'container-sizing', axis, value: next },
      );
    return {
      current,
      select:
        choices.length > 1 ? (
          <Select
            aria-label={`${horizontal ? 'Width' : 'Height'} sizing`}
            appearance='plain'
            className='w-4 shrink-0 [&>span]:sr-only'
            menuMinWidth={128}
            value={isMixed(current) ? '' : current}
            placeholder='Mixed'
            options={options}
            onChange={(value) => apply(value as SizingChoice)}
            onOptionActivity={(value) =>
              value === null
                ? preview.clear()
                : showPreview(value as SizingChoice)
            }
          />
        ) : null,
    };
  };
  const widthSizing = sizingField('horizontal');
  const heightSizing = sizingField('vertical');

  return (
    <div
      data-transform-section=''
      className='px-3 pb-2.5 pt-2.5'
      style={{ borderBottom: '0.5px solid var(--panel-separator)' }}
    >
      <Properties.Stack gap='1.5'>
        {supportsAutoLayout && (
          <div>
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.children.flexLayout,
              )}
            >
              <AutoLayoutModeSelector selection={selection} />
            </PropertyDecisionBoundary>
          </div>
        )}

        <Properties.Field
          className='!items-start'
          gutter={
            canConstrain ? (
              <PropertyDecisionBoundary
                availability={selection.property(
                  PROPERTY_TARGET.constraints.horizontal,
                )}
              >
                <div>
                  <ConstraintsToggleButton
                    open={constraintsOpen}
                    onToggle={() => setConstraintsOpen((open) => !open)}
                    horizontal={constraintH}
                    vertical={constraintV}
                  />
                </div>
              </PropertyDecisionBoundary>
            ) : undefined
          }
        >
          <div className='relative'>
            <div
              aria-hidden='true'
              className='pointer-events-none absolute inset-y-0 left-1/2 border-l border-[var(--panel-separator)]'
            />
            <Properties.Stack gap='1.5'>
              <div
                data-transform-column='layout'
                className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
              >
                <div className='min-w-0 pr-2'>
                  <PropertyDecisionBoundary
                    availability={selection.property(
                      PROPERTY_TARGET.transform.width,
                    )}
                  >
                    <SizeField select={widthSizing.select}>
                      <PropertyInput
                        nodeId={firstId}
                        sceneTarget={singleSceneTarget}
                        target={{ kind: 'transform', field: 'width' }}
                        label='W'
                        ariaLabel='Width'
                        value={valueOrFallback<number>(width, 0)}
                        onChange={setWidth}
                        editBinding={widthEdit}
                        readOnly={isLineOrArrow}
                        min={1}
                        mixed={isMixed(width)}
                        mixedDetails={popover('width')}
                        displayValueOverride={sizingDisplay(
                          widthSizing.current,
                        )}
                        {...(widthSizing.select ? INLINE_INPUT : {})}
                      />
                    </SizeField>
                  </PropertyDecisionBoundary>
                </div>
                <div className='min-w-0 pl-2'>
                  <PropertyDecisionBoundary
                    availability={selection.property(
                      PROPERTY_TARGET.transform.height,
                    )}
                  >
                    <SizeField select={heightSizing.select}>
                      <PropertyInput
                        nodeId={firstId}
                        sceneTarget={singleSceneTarget}
                        target={{ kind: 'transform', field: 'height' }}
                        label='H'
                        ariaLabel='Height'
                        value={valueOrFallback<number>(height, 0)}
                        onChange={setHeight}
                        editBinding={heightEdit}
                        readOnly={isLineOrArrow}
                        min={1}
                        mixed={isMixed(height)}
                        mixedDetails={popover('height')}
                        displayValueOverride={sizingDisplay(
                          heightSizing.current,
                        )}
                        {...(heightSizing.select ? INLINE_INPUT : {})}
                      />
                    </SizeField>
                  </PropertyDecisionBoundary>
                </div>
              </div>

              <div
                data-transform-actions
                className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
              >
                <div className='min-w-0 pr-2'>
                  <PropertyDecisionBoundary
                    availability={selection.property(
                      PROPERTY_TARGET.transform.rotation,
                    )}
                  >
                    <PropertyInput
                      // Rotation needs the same source metadata as X/Y and W/H so
                      // token bindings remain visible and detachable in this panel.
                      nodeId={firstId}
                      sceneTarget={singleSceneTarget}
                      target={{ kind: 'transform', field: 'rotation' }}
                      label={<RotateCw size={12} />}
                      ariaLabel='Rotation'
                      value={valueOrFallback<number>(rotation, 0)}
                      onChange={setRotation}
                      suffix='°'
                      mixed={isMixed(rotation)}
                      mixedDetails={popover('rotation')}
                    />
                  </PropertyDecisionBoundary>
                </div>
                <div className='min-w-0 pl-2'>
                  <div
                    data-transform-action-buttons
                    className='flex w-full overflow-hidden rounded-md [&>button+button]:border-l [&>button+button]:border-[var(--panel-separator)]'
                    style={{ background: 'var(--panel-input-bg)' }}
                  >
                    <PropertyDecisionBoundary
                      availability={selection.property(
                        PROPERTY_TARGET.transform.rotation,
                      )}
                    >
                      <TransformActionButton
                        onClick={rotate90}
                        title='Rotate 90°'
                        icon={<RotateCw size={14} />}
                      />
                    </PropertyDecisionBoundary>
                    <PropertyDecisionBoundary
                      availability={selection.property(
                        PROPERTY_TARGET.transform.flipHorizontal,
                      )}
                    >
                      <TransformActionButton
                        onClick={toggleFlipHorizontal}
                        title='Flip horizontal'
                        icon={<FlipHorizontal2 size={14} />}
                      />
                      <TransformActionButton
                        onClick={toggleFlipVertical}
                        title='Flip vertical'
                        icon={<FlipVertical2 size={14} />}
                      />
                    </PropertyDecisionBoundary>
                  </div>
                </div>
              </div>
            </Properties.Stack>
          </div>
        </Properties.Field>

        {constraintsOpen && (
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.constraints.horizontal,
            )}
          >
            <Properties.Field>
              <ConstraintsSection selection={selection} />
            </Properties.Field>
          </PropertyDecisionBoundary>
        )}

        {supportsAutoLayout && (
          <PropertyDecisionBoundary
            availability={selection.property(
              PROPERTY_TARGET.children.flexLayoutLeaf.distribution.gap,
            )}
          >
            <AutoLayoutDetails
              selection={selection}
              hasConstraintsGutter={canConstrain}
            />
          </PropertyDecisionBoundary>
        )}

        {showPosition && (
          <Properties.Field>
            <div
              data-transform-column='position'
              className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
            >
              <div className='min-w-0 pr-2'>
                <PropertyDecisionBoundary
                  availability={selection.property(PROPERTY_TARGET.transform.x)}
                >
                  <PropertyInput
                    nodeId={positionReadOnly ? undefined : firstId}
                    sceneTarget={singleSceneTarget}
                    target={
                      positionReadOnly
                        ? undefined
                        : { kind: 'transform', field: 'x' }
                    }
                    label='X'
                    showUnboundTokenPicker={false}
                    value={valueOrFallback<number>(x, 0)}
                    onChange={setX}
                    readOnly={positionReadOnly}
                    mixed={isMixed(x)}
                    mixedDetails={popover('x')}
                  />
                </PropertyDecisionBoundary>
              </div>
              <div className='min-w-0 pl-2'>
                <PropertyDecisionBoundary
                  availability={selection.property(PROPERTY_TARGET.transform.y)}
                >
                  <PropertyInput
                    nodeId={positionReadOnly ? undefined : firstId}
                    sceneTarget={singleSceneTarget}
                    target={
                      positionReadOnly
                        ? undefined
                        : { kind: 'transform', field: 'y' }
                    }
                    label='Y'
                    showUnboundTokenPicker={false}
                    value={valueOrFallback<number>(y, 0)}
                    onChange={setY}
                    readOnly={positionReadOnly}
                    mixed={isMixed(y)}
                    mixedDetails={popover('y')}
                  />
                </PropertyDecisionBoundary>
              </div>
            </div>
          </Properties.Field>
        )}

        <PropertyDecisionBoundary
          availability={selection.property(
            PROPERTY_TARGET.children.clipContent,
          )}
        >
          <Properties.Field>
            <div className='inline-flex items-center gap-1.5'>
              <Properties.Label
                htmlFor={clipContentInputId}
                className='cursor-pointer'
              >
                Clip content
              </Properties.Label>
              <Toggle
                id={clipContentInputId}
                checked={valueOrFallback(clipContent, false)}
                onChange={setClipContent}
                checkedColor='black'
              />
            </div>
          </Properties.Field>
        </PropertyDecisionBoundary>
      </Properties.Stack>
    </div>
  );
}
