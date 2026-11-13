import { useState } from 'react';
import type { Fill, BlendMode, Paint } from '@repo/paint';
import { useFill } from '../hooks/useFill';
import { useTextFill } from '../hooks/useTextFill';
import type { TextRange } from '@repo/engine/nodes';
import { BLACK, solidFill } from '@repo/paint';
import { Properties } from '../index';
import { PaintRow, MixedPaintRow } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { PropertySelect } from '../components/PropertySelect';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/tokens';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { createDefaultShapeFill } from '@repo/engine/nodes';
import { ProgramFillRow } from './ProgramFillRow';

// The fill "+" seeds when collapsing a mixed selection — matches `useFill`'s
// own `newFill` gray, so "Add fill" and "collapse mixed" land the same paint.
const DEFAULT_FILL_PAINT: Paint = createDefaultShapeFill().paint;

export function FillInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  return selection.targets.length > 0 &&
    selection.targets.every(
      ({ node }) => node.components.text !== undefined,
    ) ? (
    <TextFillInputs selection={selection} />
  ) : (
    <ShapeFillInputs selection={selection} />
  );
}

function ShapeFillInputs({ selection }: { selection: PropertyPanelSelection }) {
  const state = useFill(selection.targets);
  return <FillSection selection={selection} state={state} />;
}

function TextFillInputs({ selection }: { selection: PropertyPanelSelection }) {
  const state = useTextFill(selection.targets);
  return (
    <FillSection
      selection={selection}
      state={state}
      range={state.range}
      canBind={state.bindingEnabled}
      defaultPaint={solidFill(BLACK).paint}
    />
  );
}

function FillSection({
  selection,
  state,
  range,
  canBind = true,
  defaultPaint = DEFAULT_FILL_PAINT,
}: {
  selection: PropertyPanelSelection;
  state: ReturnType<typeof useFill>;
  range?: TextRange;
  canBind?: boolean;
  defaultPaint?: Paint;
}) {
  const {
    fills,
    mixed,
    addFill,
    removeFill,
    updateFill,
    toggleFillVisibility,
    collapseTo,
    clearAll,
    programPaintsAt,
    setProgramInput,
  } = state;
  // PaintRow's token-binding plumbing requires a single nodeId. Multi
  // selection currently hides that plumbing (no detach button); the underlying
  // write still fans out to all ids via the hook.
  const nodeId = canBind ? (selection.bindingNodeId ?? '') : '';

  // Keep the Mixed row mounted while its collapse picker is open: the first pick
  // flips `mixed` false, and unmounting mid-drag would tear the picker down.
  const [collapsing, setCollapsing] = useState(false);
  const showMixed = mixed || collapsing;

  return (
    <Properties.Section
      label='Fill'
      showDisclosure={showMixed || fills.length > 0}
      empty={!showMixed && fills.length === 0}
      action={
        selection.targets.length >= 1 ? (
          // A mixed selection's "+" collapses to one default fill ("click + to
          // replace mixed content"); a uniform selection's "+" appends a fill.
          <SectionAddButton
            label={mixed ? 'Replace mixed fills' : 'Add fill'}
            onClick={mixed ? () => collapseTo(defaultPaint, 1) : addFill}
          />
        ) : null
      }
    >
      <Properties.Stack gap='1'>
        {showMixed ? (
          <MixedPaintRow
            onCollapse={collapseTo}
            onClearAll={clearAll}
            onPickerOpenChange={setCollapsing}
          />
        ) : (
          <>
            {/* Index keys keep an open picker mounted when an imported,
                unkeyed Fill acquires its stable referenceId. Removing a middle
                Fill can reuse row UI state; edits still address paint identities. */}
            {fills.map((fill, i) =>
              fill.paint.type === 'program' ? (
                <ProgramFillRow
                  key={i}
                  fill={fill}
                  items={programPaintsAt(i)}
                  position={i + 1}
                  onInputChange={(programId, spec, value) =>
                    setProgramInput(i, programId, spec, value)
                  }
                  onOpacityChange={(opacity) => updateFill(i, { opacity })}
                  onToggleVisibility={() => toggleFillVisibility(i)}
                  onRemove={() => removeFill(i)}
                />
              ) : (
                <FillRow
                  key={i}
                  index={i}
                  nodeId={nodeId}
                  fill={fill}
                  range={range}
                  onPaintChange={(paint, opacity) =>
                    updateFill(i, { paint, opacity })
                  }
                  onOpacityChange={(opacity) => updateFill(i, { opacity })}
                  onBlendModeChange={(blendMode) =>
                    updateFill(i, { blendMode })
                  }
                  onToggleVisibility={() => toggleFillVisibility(i)}
                  onRemove={() => removeFill(i)}
                />
              ),
            )}
          </>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/**
 * Per-fill row. Extracted so `useStableTargetKey` runs once per fill and
 * produces a render-stable binding key even when the fill has no
 * `referenceId` yet (cached fallback id).
 */
function FillRow({
  index,
  nodeId,
  fill,
  range,
  onPaintChange,
  onOpacityChange,
  onBlendModeChange,
  onToggleVisibility,
  onRemove,
}: {
  /** This fill's position in `fills[]` — passed to the write-back as
   * `itemIndex` so a commit targets THIS fill even when several fills are still
   * unstamped (see engine `ensureCollectionReferenceId`). */
  index: number;
  nodeId: string;
  fill: Fill;
  range?: TextRange;
  onPaintChange: (paint: Fill['paint'], opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onBlendModeChange: (blendMode: BlendMode) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
}) {
  const fillKey = useStableTargetKey(fill.referenceId);
  const paintTarget: BindingTarget = {
    kind: 'fill',
    fillKey,
    field: 'paint',
    itemIndex: index,
    ...(range ? { range } : {}),
  };
  const opacityTarget: BindingTarget = {
    kind: 'fill',
    fillKey,
    field: 'opacity',
    itemIndex: index,
    ...(range ? { range } : {}),
  };
  const position = index + 1;

  return (
    <div role='group' aria-label={`Fill ${position}`}>
      <Properties.Stack gap='0.5'>
        <PaintRow
          nodeId={nodeId}
          paint={fill.paint}
          opacity={fill.opacity}
          visible={fill.visible}
          paintTarget={paintTarget}
          opacityTarget={opacityTarget}
          onPaintChange={onPaintChange}
          onOpacityChange={onOpacityChange}
          onToggleVisibility={onToggleVisibility}
          onRemove={onRemove}
          rowLabel={`Fill ${position}`}
          kind='fill'
          position={position}
        />
        {fill.blendMode && fill.blendMode !== 'normal' && (
          <Properties.Field>
            <InputRow>
              <PropertySelect
                aria-label={`Fill ${position} blend mode`}
                value={fill.blendMode}
                onChange={(v) => onBlendModeChange(v as BlendMode)}
                options={BLEND_OPTIONS}
                className='flex-1'
              />
            </InputRow>
          </Properties.Field>
        )}
      </Properties.Stack>
    </div>
  );
}
