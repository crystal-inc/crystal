import { useState, type ReactNode } from 'react';
import { Link } from '@repo/ui-kit/icons';
import type { FlexContainerSizing, FlexItemSizing } from '@repo/engine/layout';
import { type SelectOption } from '@repo/ui-kit/inputs/Select';
import { PropertySelect } from '../components/PropertySelect';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import {
  MIXED,
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';
import { useAutoLayoutCanvasPreview } from '../hooks/useAutoLayoutCanvasPreview';
import { useTransform } from '../hooks/useTransform';
import { useAutoLayout, useLayoutChild } from '../hooks/useAutoLayout';
import { useTextSizing } from '../hooks/useTextSizing';
import { PropertyInput } from '../inputs';
import { PanelToggleButton } from '../components/PanelToggleButton';
import { MixedValuesPopover } from '../components/MixedValuesPopover';
import { roundPanelValue } from '../utils/roundPanelValue';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';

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

/** Width and height, each with its sizing mode (Fixed / Hug / Fill) when the
 *  node's layout offers more than one, and a toggle that keeps their ratio.
 *  The lock is a panel preference, not document state. */
export function SizeInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const [ratioLocked, setRatioLocked] = useState(false);
  const {
    width,
    height,
    isLineOrArrow,
    exists,
    setWidth,
    setHeight,
    widthEdit,
    heightEdit,
  } = useTransform(selection.targets, { lockAspectRatio: ratioLocked });
  const { layout, setWidthSizing, setHeightSizing } = useAutoLayout(
    selection.targets,
  );
  const child = useLayoutChild(selection.targets);
  const text = useTextSizing(
    selection.targets,
    child.sizingIntentsFor,
    child.isInsideAutoLayout,
  );
  const preview = useAutoLayoutCanvasPreview(selection);
  const firstId = selection.bindingNodeId;
  const singleSceneTarget =
    selection.targets.length === 1 ? selection.targets[0]?.target : undefined;
  const { nodes } = selection;

  // Per-node value lists for the Mixed popover, built only for a
  // multi-selection and only while its details are open.
  const display = {
    width: (n: (typeof nodes)[number]): ReactNode =>
      roundPanelValue(n.components.transform.width),
    height: (n: (typeof nodes)[number]): ReactNode =>
      roundPanelValue(n.components.transform.height),
  };
  const popover = (kind: keyof typeof display) =>
    selection.targets.length < 2 ? undefined : (
      <MixedValuesPopover
        getItems={() =>
          nodes.map((n) => ({
            id: n.id,
            name: n.name,
            display: display[kind](n),
          }))
        }
      />
    );
  if (!exists) return null;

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
    // A text hugs through its own auto-resize, so it offers Hug without a
    // layout of its own.
    const textHugs = text.isText
      ? horizontal
        ? text.widthHugs
        : text.heightHugs
      : undefined;
    const choices: SizingChoice[] = [
      'fixed',
      ...(layout || text.isText ? (['hug'] as const) : []),
      // Fill needs a place in the flow; an absolute child has none.
      ...(child.isInsideAutoLayout &&
      child.values!.participation === 'flow' &&
      !fillUnavailable
        ? (['fill'] as const)
        : []),
    ];
    const current = sizingChoice(
      textHugs === undefined
        ? containerSizing
        : isMixed(textHugs)
          ? MIXED
          : textHugs
            ? 'hug'
            : 'fixed',
      itemSizing,
    );
    const options: SelectOption[] = choices.map((value) => ({
      value,
      label: SIZING_LABEL[value],
    }));
    const apply = (next: SizingChoice) => {
      if (text.isText) {
        if (current !== next) text.setSizing(axis, next);
        return;
      }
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
      // A text's Hug and Fixed are resize modes, not a layout to project.
      text.isText && next !== 'fill'
        ? preview.clear()
        : preview.show(
            next === 'fill' || !layout
              ? { kind: 'child-sizing', axis, value: next }
              : { kind: 'container-sizing', axis, value: next },
          );
    return {
      current,
      select:
        choices.length > 1 ? (
          <PropertySelect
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
      data-transform-column='layout'
      className='relative grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
    >
      {/* The W | H divider, broken in the middle by the ratio lock: the lock
            joins the two sides it binds. Lines and arrows have no ratio. */}
      <div className='absolute inset-y-0 left-1/2 flex -translate-x-1/2 flex-col items-center'>
        <div
          aria-hidden='true'
          className='w-0 flex-1 border-l border-[var(--panel-separator)]'
        />
        {!isLineOrArrow && (
          <PanelToggleButton
            active={ratioLocked}
            label='Lock aspect ratio'
            icon={<Link size={12} />}
            onClick={() => setRatioLocked((locked) => !locked)}
            className='!size-4'
          />
        )}
        <div
          aria-hidden='true'
          className='w-0 flex-1 border-l border-[var(--panel-separator)]'
        />
      </div>
      <div className={isLineOrArrow ? 'min-w-0 pr-2' : 'min-w-0 pr-4'}>
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.transform.width)}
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
              displayValueOverride={sizingDisplay(widthSizing.current)}
              {...(widthSizing.select ? INLINE_INPUT : {})}
            />
          </SizeField>
        </PropertyDecisionBoundary>
      </div>
      <div className={isLineOrArrow ? 'min-w-0 pl-2' : 'min-w-0 pl-4'}>
        <PropertyDecisionBoundary
          availability={selection.property(PROPERTY_TARGET.transform.height)}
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
              displayValueOverride={sizingDisplay(heightSizing.current)}
              {...(heightSizing.select ? INLINE_INPUT : {})}
            />
          </SizeField>
        </PropertyDecisionBoundary>
      </div>
    </div>
  );
}
