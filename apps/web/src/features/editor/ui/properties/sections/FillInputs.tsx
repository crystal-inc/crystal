import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { type BlendMode } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { PropertyInput, ColorInput } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import type { BindingTarget } from '@repo/engine/variables';

function getFillTarget(fill: { referenceId?: string }, field: 'paint' | 'opacity'): BindingTarget {
  return { kind: 'fill', fillKey: fill.referenceId ?? generateId(), field };
}

export function FillInputs({ nodeId }: { nodeId: string }) {
  const { fills, addFill, removeFill, updateFill, toggleFillVisibility } = useFill(nodeId);

  return (
    <Properties.Section
      label="Fill"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />}
    >
      <Properties.Stack gap="1">
        {fills.map((fill, i) => (
          <Properties.Stack key={i} gap="0.5">
            <InputRow className="group">
              <ColorInput
                paint={fill.paint}
                opacity={fill.opacity}
                onPaintChange={(paint, opacity) => updateFill(i, { paint, opacity })}
                nodeId={nodeId}
                target={getFillTarget(fill, 'paint')}
                extraPickerTabs={
                  <DocumentColors onSelect={(color) => updateFill(i, { paint: { type: 'solid', color } })} />
                }
              />
              <PropertyInput
                value={Math.round(fill.opacity * 100)}
                onChange={(v) => updateFill(i, { opacity: v / 100 })}
                nodeId={nodeId}
                target={getFillTarget(fill, 'opacity')}
                suffix="%"
                min={0}
                max={100}
                variant="inline"
                className="!w-16 !px-1"
              />
              <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" className="opacity-60 group-hover:opacity-100 transition-opacity" onClick={() => toggleFillVisibility(i)} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
            </InputRow>
            {fill.blendMode && fill.blendMode !== 'normal' && (
              <InputRow>
                <Select
                  value={fill.blendMode}
                  onChange={(v) => updateFill(i, { blendMode: v as BlendMode })}
                  options={BLEND_OPTIONS}
                  className="text-[10px] flex-1"
                />
              </InputRow>
            )}
          </Properties.Stack>
        ))}
        {fills.length === 0 && <span className="text-[11px] text-foreground-muted italic opacity-60">No fills</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
