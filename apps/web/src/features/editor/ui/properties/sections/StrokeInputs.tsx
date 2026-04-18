import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { type Stroke, type BlendMode } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { PropertyInput, ColorInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { StrokeWidthIcon } from '@repo/ui-kit/icons';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import type { BindingTarget } from '@repo/engine/variables';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

function strokeTarget(stroke: { referenceId?: string }, field: 'paint' | 'opacity' | 'width'): BindingTarget {
  return { kind: 'stroke', strokeKey: stroke.referenceId ?? generateId(), field };
}

export function StrokeInputs({ nodeId }: { nodeId: string }) {
  const { strokes, addStroke, removeStroke, updateStroke, toggleStrokeVisibility } = useStroke(nodeId);

  return (
    <Properties.Section
      label="Stroke"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addStroke} />}
    >
      <Properties.Stack gap="1.5">
        {strokes.map((stroke, i) => (
          <Properties.Stack key={i}>
            <InputRow className="group">
              <ColorInput
                paint={stroke.paint}
                opacity={stroke.opacity}
                onPaintChange={(paint, opacity) => updateStroke(i, { paint, opacity })}
                nodeId={nodeId}
                target={strokeTarget(stroke, 'paint')}
                extraPickerTabs={
                  <DocumentColors onSelect={(color) => updateStroke(i, { paint: { type: 'solid', color } })} />
                }
              />
              <PropertyInput
                value={Math.round(stroke.opacity * 100)}
                onChange={(v) => updateStroke(i, { opacity: v / 100 })}
                suffix="%"
                min={0}
                max={100}
                variant="inline"
                className="!w-16 !px-1"
              />
              <IconButton icon={stroke.visible ? Eye : EyeOff} variant="compact" className="opacity-60 group-hover:opacity-100 transition-opacity" onClick={() => toggleStrokeVisibility(i)} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeStroke(i)} />
            </InputRow>
            <InputRow className="group">
              <PropertyInput
                nodeId={nodeId}
                target={strokeTarget(stroke, 'width')}
                label={<StrokeWidthIcon />}
                value={stroke.width}
                onChange={(v) => updateStroke(i, { width: v })}
                min={0}
                variant="inline"
                className="!w-14 !px-1"
              />
              <Select value={stroke.position} onChange={(v) => updateStroke(i, { position: v as Stroke['position'] })} options={POSITION_OPTIONS} className="flex-1" />
            </InputRow>
            {stroke.blendMode && stroke.blendMode !== 'normal' && (
              <InputRow>
                <Select
                  value={stroke.blendMode}
                  onChange={(v) => updateStroke(i, { blendMode: v as BlendMode })}
                  options={BLEND_OPTIONS}
                  className="text-[10px] flex-1"
                />
              </InputRow>
            )}
          </Properties.Stack>
        ))}
        {strokes.length === 0 && <span className="text-[11px] text-foreground-muted italic opacity-60">No strokes</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
