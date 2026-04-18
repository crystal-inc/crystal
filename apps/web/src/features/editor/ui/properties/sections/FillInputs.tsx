import { Plus } from 'lucide-react';
import { type BlendMode } from '@repo/paint';
import { generateId } from '@repo/shared/utils/id';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { PaintRow } from '../inputs';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Select } from '@repo/ui-kit/inputs/Select';
import { DocumentColors } from '@/features/editor/ui/properties/color';
import { BLEND_OPTIONS } from '@/features/editor/core/constants';
import type { BindingTarget } from '@repo/engine/variables';

function fillTarget(fill: { referenceId?: string }, field: 'paint' | 'opacity'): BindingTarget {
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
            <PaintRow
              nodeId={nodeId}
              paint={fill.paint}
              opacity={fill.opacity}
              visible={fill.visible}
              paintTarget={fillTarget(fill, 'paint')}
              opacityTarget={fillTarget(fill, 'opacity')}
              onPaintChange={(paint, opacity) => updateFill(i, { paint, opacity })}
              onOpacityChange={(opacity) => updateFill(i, { opacity })}
              onToggleVisibility={() => toggleFillVisibility(i)}
              onRemove={() => removeFill(i)}
              extraPickerTabs={
                <DocumentColors onSelect={(color) => updateFill(i, { paint: { type: 'solid', color } })} />
              }
            />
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
