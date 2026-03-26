import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useStroke } from '../hooks/useStroke';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { HexInput } from '@repo/ui-kit/inputs/HexInput';
import type { Stroke } from '@repo/engine/nodes';

const POSITION_OPTIONS = [
  { value: 'inside', label: 'Inside' },
  { value: 'center', label: 'Center' },
  { value: 'outside', label: 'Outside' },
];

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
            <InputRow>
              <div className="w-4 h-4 rounded-sm shrink-0 border border-border" style={{ backgroundColor: stroke.color }} />
              <HexInput value={stroke.color} onChange={(v) => updateStroke(i, { color: v })} />
              <IconButton icon={stroke.visible ? Eye : EyeOff} variant="compact" onClick={() => toggleStrokeVisibility(i)} />
              <IconButton icon={Minus} variant="compact" onClick={() => removeStroke(i)} />
            </InputRow>
            <Properties.Grid columns={3}>
              <ScrubInput label="W" value={stroke.width} onChange={(v) => updateStroke(i, { width: v })} min={0} />
              <Select value={stroke.position} onChange={(v) => updateStroke(i, { position: v as Stroke['position'] })} options={POSITION_OPTIONS} className="px-1.5" />
              <ScrubInput value={Math.round(stroke.opacity * 100)} onChange={(v) => updateStroke(i, { opacity: v / 100 })} suffix="%" min={0} max={100} />
            </Properties.Grid>
          </Properties.Stack>
        ))}
        {strokes.length === 0 && <span className="text-[10px] text-foreground-muted">No strokes</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
