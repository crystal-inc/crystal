import { Plus } from 'lucide-react';
import type { Fill, BlendMode, RGBA } from '@repo/paint';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { PaintRow } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import { useStableTargetKey } from '@/features/editor/core/values/hooks';
import type { BindingTarget } from '@repo/engine/variables';

export function FillInputs({ ids }: { ids: readonly string[] }) {
  const { fills, addFill, removeFill, updateFill, toggleFillVisibility } = useFill(ids);
  // PaintRow's variable-binding plumbing requires a single nodeId. Multi
  // selection currently hides that plumbing (no detach button); the underlying
  // doc.atomic write still fans out to all ids via the hook.
  const nodeId = ids.length === 1 ? ids[0] : '';

  return (
    <Properties.Section
      label="Fill"
      action={
        ids.length >= 1 ? (
          <IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />
        ) : null
      }
    >
      <Properties.Stack gap="1">
        {/* Index key: fills are append-only (never reordered), so the index is
            stable. Crucially it does NOT change when a fill gains a `referenceId`
            mid-session (first bind / first color modifier from inside the open
            picker) — a key that flipped there would remount the row and close
            the open color-picker popover. */}
        {fills.map((fill, i) => (
          <FillRow
            key={i}
            nodeId={nodeId}
            fill={fill}
            onPaintChange={(paint, opacity) => updateFill(i, { paint, opacity })}
            onOpacityChange={(opacity) => updateFill(i, { opacity })}
            onBlendModeChange={(blendMode) => updateFill(i, { blendMode })}
            onToggleVisibility={() => toggleFillVisibility(i)}
            onRemove={() => removeFill(i)}
            onPickColor={(color) => updateFill(i, { paint: { type: 'solid', color } })}
          />
        ))}
        {fills.length === 0 && (
          <div className="flex items-center h-7 text-[11px] text-foreground-muted italic opacity-60">No fills</div>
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
  nodeId, fill,
  onPaintChange, onOpacityChange, onBlendModeChange,
  onToggleVisibility, onRemove, onPickColor,
}: {
  nodeId: string;
  fill: Fill;
  onPaintChange: (paint: Fill['paint'], opacity: number) => void;
  onOpacityChange: (opacity: number) => void;
  onBlendModeChange: (blendMode: BlendMode) => void;
  onToggleVisibility: () => void;
  onRemove: () => void;
  onPickColor: (color: RGBA) => void;
}) {
  const fillKey = useStableTargetKey(fill.referenceId);
  const paintTarget: BindingTarget = { kind: 'fill', fillKey, field: 'paint' };
  const opacityTarget: BindingTarget = { kind: 'fill', fillKey, field: 'opacity' };

  return (
    <Properties.Stack gap="0.5">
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
        extraPickerTabs={<DocumentColors onSelect={onPickColor} />}
      />
      {fill.blendMode && fill.blendMode !== 'normal' && (
        <InputRow>
          <Select
            value={fill.blendMode}
            onChange={(v) => onBlendModeChange(v as BlendMode)}
            options={BLEND_OPTIONS}
            className="text-[10px] flex-1"
          />
        </InputRow>
      )}
    </Properties.Stack>
  );
}
