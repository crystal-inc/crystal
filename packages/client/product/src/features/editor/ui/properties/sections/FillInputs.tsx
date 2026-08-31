import { useState } from 'react';
import type { Fill, BlendMode, Paint } from '@repo/paint';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { PaintRow, MixedPaintRow } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/tokens';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { createDefaultShapeFill } from '@repo/engine/nodes';

// The fill "+" seeds when collapsing a mixed selection — matches `useFill`'s
// own `newFill` gray, so "Add fill" and "collapse mixed" land the same paint.
const DEFAULT_FILL_PAINT: Paint = createDefaultShapeFill().paint;

export function FillInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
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
  } = useFill(selection.targets);
  // PaintRow's token-binding plumbing requires a single nodeId. Multi
  // selection currently hides that plumbing (no detach button); the underlying
  // write still fans out to all ids via the hook.
  const nodeId = selection.bindingNodeId ?? '';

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
            onClick={mixed ? () => collapseTo(DEFAULT_FILL_PAINT, 1) : addFill}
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
            {/* Index key (deliberately NOT `referenceId ?? i`): a fill gains a
                `referenceId` mid-session the moment a bind or a color modifier is
                applied from inside the OPEN picker. A referenceId-derived key would
                flip at that instant → remount the row → close the popover the user
                is mid-interaction with. An index key never flips, so the picker
                survives. `referenceId` can't be the key here at all — it's owned by
                the binding subsystem (stamped on bind, stripped on unbind), so it's
                neither stable nor present from creation. Trade-off: removing a fill
                from the MIDDLE shifts later rows under a reused instance, briefly
                bleeding transient row-local UI state (open picker / focus) onto the
                shifted item — never document data. EffectsInputs keeps
                `referenceId ?? i` because effects have no in-popover modifier flow,
                so they never hit the flip and benefit from per-item identity. */}
            {fills.map((fill, i) => (
              <FillRow
                key={i}
                index={i}
                nodeId={nodeId}
                fill={fill}
                onPaintChange={(paint, opacity) =>
                  updateFill(i, { paint, opacity })
                }
                onOpacityChange={(opacity) => updateFill(i, { opacity })}
                onBlendModeChange={(blendMode) => updateFill(i, { blendMode })}
                onToggleVisibility={() => toggleFillVisibility(i)}
                onRemove={() => removeFill(i)}
              />
            ))}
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
  };
  const opacityTarget: BindingTarget = {
    kind: 'fill',
    fillKey,
    field: 'opacity',
    itemIndex: index,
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
              <Select
                aria-label={`Fill ${position} blend mode`}
                value={fill.blendMode}
                onChange={(v) => onBlendModeChange(v as BlendMode)}
                options={BLEND_OPTIONS}
                className='text-caption flex-1'
              />
            </InputRow>
          </Properties.Field>
        )}
      </Properties.Stack>
    </div>
  );
}
