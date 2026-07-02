import type { Stroke, BlendMode, RGBA } from '@repo/paint';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { PropertyInput, PaintRow } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { StrokeWidthIcon } from '@repo/ui-kit/icons';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/variables';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

export function StrokeInputs({ ids }: { ids: readonly string[] }) {
  const { strokes, addStroke, removeStroke, updateStroke, toggleStrokeVisibility } = useStroke(ids);
  const nodeId = ids.length === 1 ? ids[0] : '';

  return (
    <Properties.Section
      label="Stroke"
      action={
        ids.length >= 1 ? (
          <SectionAddButton label="Add stroke" onClick={addStroke} />
        ) : null
      }
    >
      <Properties.Stack gap="1.5">
        {/* Index key (deliberately NOT `referenceId ?? i`) — same reasoning as
            FillInputs: a stroke gains a `referenceId` mid-session on the first
            bind / color modifier from the OPEN picker, and a referenceId-derived
            key would flip there → remount → close the popover. `referenceId` is
            owned by the binding subsystem (not stable, not present at creation),
            so it can't be the key. Trade-off: a middle removal briefly bleeds
            transient row-local UI state onto the shifted item, never data. */}
        {strokes.map((stroke, i) => (
          <StrokeRow
            key={i}
            nodeId={nodeId}
            stroke={stroke}
            onPaintChange={(paint, opacity) => updateStroke(i, { paint, opacity })}
            onOpacityChange={(opacity) => updateStroke(i, { opacity })}
            onWidthChange={(width) => updateStroke(i, { width })}
            onPositionChange={(position) => updateStroke(i, { position })}
            onBlendModeChange={(blendMode) => updateStroke(i, { blendMode })}
            onToggleVisibility={() => toggleStrokeVisibility(i)}
            onRemove={() => removeStroke(i)}
            onPickColor={(color) => updateStroke(i, { paint: { type: 'solid', color } })}
          />
        ))}
        {strokes.length === 0 && (
          <div className="flex items-center h-7 text-[11px] text-foreground-muted italic opacity-60">No strokes</div>
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

/**
 * Per-stroke row. Extracted so `useStableTargetKey` runs once per stroke
 * (see `FillInputs` for the same pattern).
 */
function StrokeRow({
  nodeId, stroke,
  onPaintChange, onOpacityChange, onWidthChange, onPositionChange, onBlendModeChange,
  onToggleVisibility, onRemove, onPickColor,
}: {
  nodeId: string;
  stroke: Stroke;
  onPaintChange: (paint: Stroke['paint'], opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onWidthChange: (width: number) => void;
  onPositionChange: (position: Stroke['position']) => void;
  onBlendModeChange: (blendMode: BlendMode) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
  onPickColor: (color: RGBA) => void;
}) {
  const strokeKey = useStableTargetKey(stroke.referenceId);
  const paintTarget: BindingTarget = { kind: 'stroke', strokeKey, field: 'paint' };
  const opacityTarget: BindingTarget = { kind: 'stroke', strokeKey, field: 'opacity' };
  const widthTarget: BindingTarget = { kind: 'stroke', strokeKey, field: 'width' };

  return (
    <Properties.Stack>
      <PaintRow
        nodeId={nodeId}
        paint={stroke.paint}
        opacity={stroke.opacity}
        visible={stroke.visible}
        paintTarget={paintTarget}
        opacityTarget={opacityTarget}
        onPaintChange={onPaintChange}
        onOpacityChange={onOpacityChange}
        onToggleVisibility={onToggleVisibility}
        onRemove={onRemove}
        extraPickerTabs={<DocumentColors onSelect={onPickColor} />}
      />
      <InputRow className="group">
        <PropertyInput
          nodeId={nodeId}
          target={widthTarget}
          label={<StrokeWidthIcon />}
          value={stroke.width}
          onChange={onWidthChange}
          min={0}
          variant="inline"
          className="!w-14 !px-1"
        />
        <Select
          aria-label="Stroke position"
          value={stroke.position}
          onChange={(v) => onPositionChange(v as Stroke['position'])}
          options={POSITION_OPTIONS}
          className="flex-1"
        />
      </InputRow>
      {stroke.blendMode && stroke.blendMode !== 'normal' && (
        <InputRow>
          <Select
            aria-label="Stroke blend mode"
            value={stroke.blendMode}
            onChange={(v) => onBlendModeChange(v as BlendMode)}
            options={BLEND_OPTIONS}
            className="text-[10px] flex-1"
          />
        </InputRow>
      )}
    </Properties.Stack>
  );
}
