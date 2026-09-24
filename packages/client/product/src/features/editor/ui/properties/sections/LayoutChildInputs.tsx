import { useState } from 'react';
import { useAutoLayoutCanvasPreview } from '../hooks/useAutoLayoutCanvasPreview';
import { Anchor, Ruler } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import type { FlexItemSizing } from '@repo/engine/layout';
import type { ValueSource } from '@repo/engine/nodes';
import type { BindingTarget } from '@repo/engine/tokens';
import { useNodeValueSources } from '@/features/editor/core/values/hooks';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { TokenBindTrigger } from '@/features/editor/ui/values/binding/TokenBindTrigger';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import {
  MIXED,
  isMixed,
  valueOrFallback,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';

const SIZING_OPTIONS: { value: FlexItemSizing; label: string }[] = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'hug', label: 'Hug' },
  { value: 'fill', label: 'Fill' },
];

const MIN_WIDTH_TARGET: BindingTarget = {
  kind: 'transform',
  field: 'minWidth',
};
const MAX_WIDTH_TARGET: BindingTarget = {
  kind: 'transform',
  field: 'maxWidth',
};
const MIN_HEIGHT_TARGET: BindingTarget = {
  kind: 'transform',
  field: 'minHeight',
};
const MAX_HEIGHT_TARGET: BindingTarget = {
  kind: 'transform',
  field: 'maxHeight',
};

export function LayoutChildInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    isInsideAutoLayout,
    values,
    setWidthSizing,
    setHeightSizing,
    widthFillUnavailable,
    heightFillUnavailable,
    setIsAbsolute,
    setMinWidth,
    setMaxWidth,
    setMinHeight,
    setMaxHeight,
  } = useLayoutChild(selection.targets);
  // Same convention as the neighbouring sections: binding affordances address
  // the first selected id.
  const preview = useAutoLayoutCanvasPreview(selection);
  const nodeId = selection.bindingNodeId;
  const bindings = useNodeValueSources(nodeId ?? '');

  // Min/max clamps are an advanced control — collapsed unless the child already
  // has one set (then it stays open so the value is visible).
  const hasAnyLimit =
    values?.minWidth !== undefined ||
    values?.maxWidth !== undefined ||
    values?.minHeight !== undefined ||
    values?.maxHeight !== undefined;
  const [showLimits, setShowLimits] = useState(hasAnyLimit);

  if (!isInsideAutoLayout) return null;

  const isAbsolute =
    valueOrFallback(values!.participation, 'flow') === 'absolute';
  const limitsOpen = showLimits || hasAnyLimit;

  return (
    <Properties.Section
      label='Layout child'
      action={
        <div className='flex items-center gap-0.5'>
          <ToolIconButton
            icon={<Ruler size={12} />}
            active={limitsOpen}
            showIndicator={false}
            onMouseEnter={() => preview.show({ kind: 'bounds' })}
            onMouseLeave={preview.clear}
            onFocus={() => preview.show({ kind: 'bounds' })}
            onBlur={preview.clear}
            aria-label='Toggle size limits'
            aria-pressed={limitsOpen}
            title='Min / max size'
            className='h-5 w-5 rounded-md'
            onClick={(e) => {
              e.stopPropagation();
              setShowLimits((v) => !v);
            }}
          />
          <ToolIconButton
            icon={<Anchor size={12} />}
            active={isAbsolute}
            showIndicator={false}
            aria-label='Toggle absolute position'
            aria-pressed={isMixed(values!.participation) ? 'mixed' : isAbsolute}
            title='Absolute position'
            className='h-5 w-5 rounded-md'
            onClick={(e) => {
              e.stopPropagation();
              setIsAbsolute(isMixed(values!.participation) || !isAbsolute);
            }}
          />
        </div>
      }
    >
      <Properties.Field>
        <Properties.Grid>
          <LabeledSelect
            label='W'
            ariaLabel='Layout child width sizing'
            value={values!.widthSizing}
            onChange={setWidthSizing}
            onOptionActivity={(value) =>
              value === null
                ? preview.clear()
                : preview.show({
                    kind: 'child-sizing',
                    axis: 'horizontal',
                    value: value as FlexItemSizing,
                  })
            }
            options={SIZING_OPTIONS}
            disabled={widthFillUnavailable}
          />
          <LabeledSelect
            label='H'
            ariaLabel='Layout child height sizing'
            value={values!.heightSizing}
            onChange={setHeightSizing}
            onOptionActivity={(value) =>
              value === null
                ? preview.clear()
                : preview.show({
                    kind: 'child-sizing',
                    axis: 'vertical',
                    value: value as FlexItemSizing,
                  })
            }
            options={SIZING_OPTIONS}
            disabled={heightFillUnavailable}
          />
        </Properties.Grid>
      </Properties.Field>
      {limitsOpen && (
        <Properties.Field>
          <Properties.Grid>
            <SizeLimitInput
              label='Min W'
              ariaLabel='Min width'
              value={values!.minWidth}
              onCommit={setMinWidth}
              onPreview={() =>
                preview.show({
                  kind: 'bound',
                  axis: 'horizontal',
                  bound: 'min',
                })
              }
              onClearPreview={preview.clear}
              nodeId={nodeId}
              target={MIN_WIDTH_TARGET}
              binding={getBindingForTarget(bindings, MIN_WIDTH_TARGET)}
            />
            <SizeLimitInput
              label='Max W'
              ariaLabel='Max width'
              value={values!.maxWidth}
              onCommit={setMaxWidth}
              onPreview={() =>
                preview.show({
                  kind: 'bound',
                  axis: 'horizontal',
                  bound: 'max',
                })
              }
              onClearPreview={preview.clear}
              nodeId={nodeId}
              target={MAX_WIDTH_TARGET}
              binding={getBindingForTarget(bindings, MAX_WIDTH_TARGET)}
            />
            <SizeLimitInput
              label='Min H'
              ariaLabel='Min height'
              value={values!.minHeight}
              onCommit={setMinHeight}
              onPreview={() =>
                preview.show({ kind: 'bound', axis: 'vertical', bound: 'min' })
              }
              onClearPreview={preview.clear}
              nodeId={nodeId}
              target={MIN_HEIGHT_TARGET}
              binding={getBindingForTarget(bindings, MIN_HEIGHT_TARGET)}
            />
            <SizeLimitInput
              label='Max H'
              ariaLabel='Max height'
              value={values!.maxHeight}
              onCommit={setMaxHeight}
              onPreview={() =>
                preview.show({ kind: 'bound', axis: 'vertical', bound: 'max' })
              }
              onClearPreview={preview.clear}
              nodeId={nodeId}
              target={MAX_HEIGHT_TARGET}
              binding={getBindingForTarget(bindings, MAX_HEIGHT_TARGET)}
            />
          </Properties.Grid>
        </Properties.Field>
      )}
    </Properties.Section>
  );
}

/** Optional non-negative numeric input for a min/max clamp. Empty ⇒ clears the
 *  clamp (commits `undefined`); a number sets it. Uses `useDraftEditor` so an
 *  empty field is a first-class "no clamp" state, not `0`.
 *
 *  Carries the Token-binding trigger the same way `LineHeightInput` does — a
 *  draft-editor field owns its own `<input>`, so `PropertyInput`'s affordance
 *  is not available to it and the pill/`{x}` pair is composed here. Without it
 *  a Token bound to `layout.minWidth` (right-click reaches all four whenever
 *  the layer is an auto-layout child) is written and then never shown. */
function SizeLimitInput({
  label,
  ariaLabel,
  value,
  onCommit,
  nodeId,
  target,
  binding,
  onPreview,
  onClearPreview,
}: {
  label: string;
  ariaLabel: string;
  value: WithMixed<number | undefined>;
  onCommit: (v: number | undefined) => void;
  nodeId?: string;
  target?: BindingTarget;
  binding?: ValueSource;
  onPreview: () => void;
  onClearPreview: () => void;
}) {
  const mixed = isMixed(value);
  const { bindings } = useDraftEditor<
    WithMixed<number | undefined>,
    number | undefined
  >({
    external: value,
    format: (v) => (v === MIXED || v === undefined ? '' : String(v)),
    parse: (input) => {
      const t = input.trim();
      if (t === '') return { ok: true, value: undefined };
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0)
        return { ok: false, error: 'Enter a positive number' };
      return { ok: true, value: n };
    },
    onCommit,
  });

  return (
    <div
      onMouseEnter={onPreview}
      onMouseLeave={onClearPreview}
      onFocus={onPreview}
      onBlur={onClearPreview}
    >
      <InputRow className='group'>
        <span className='shrink-0 text-label text-foreground-muted'>
          {label}
        </span>
        <input
          {...bindings}
          aria-label={ariaLabel}
          placeholder={mixed ? 'Mixed' : '–'}
          inputMode='numeric'
          className='min-w-0 flex-1 border-none bg-transparent text-right text-label tabular-nums text-foreground outline-none'
        />
        {nodeId && target && (
          <TokenBindTrigger
            nodeId={nodeId}
            target={target}
            binding={binding}
            ariaLabel={`Token binding: ${ariaLabel}`}
          />
        )}
      </InputRow>
    </div>
  );
}

interface LabeledSelectProps<T extends string> {
  label: string;
  ariaLabel: string;
  value: WithMixed<T>;
  onChange: (next: T) => void;
  options: readonly { value: T; label: string }[];
  disabled?: boolean;
  onOptionActivity?: (value: string | null) => void;
}

/** Label + the shared `Select`, laid out on a `Properties.Row` — same prefix
 *  pattern as the numeric property inputs, no bespoke `<select>` styling. */
function LabeledSelect<T extends string>({
  label,
  ariaLabel,
  value,
  onChange,
  options,
  disabled,
  onOptionActivity,
}: LabeledSelectProps<T>) {
  return (
    <Properties.Row label={label}>
      <Select
        aria-label={ariaLabel}
        value={isMixed(value) ? '__mixed__' : value}
        placeholder={isMixed(value) ? 'Mixed' : undefined}
        onChange={(v) => onChange(v as T)}
        options={[...options]}
        onOptionActivity={onOptionActivity}
        disabled={disabled}
        className='ml-2 flex-1'
      />
    </Properties.Row>
  );
}
