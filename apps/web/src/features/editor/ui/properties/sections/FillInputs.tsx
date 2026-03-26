import { Eye, EyeOff, Plus, Minus } from 'lucide-react';
import { useFill } from '../hooks/useFill';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { HexInput } from '@repo/ui-kit/inputs/HexInput';

export function FillInputs({ nodeId }: { nodeId: string }) {
  const { fills, addFill, removeFill, updateFill, toggleFillVisibility } = useFill(nodeId);

  return (
    <Properties.Section
      label="Fill"
      action={<IconButton icon={Plus} variant="compact" size={12} onClick={addFill} />}
    >
      <Properties.Stack gap="1">
        {fills.map((fill, i) => (
          <InputRow key={i}>
            {fill.type === 'gradient' ? (
              <span className="flex-1 text-[11px] text-foreground-muted">Gradient</span>
            ) : (
              <>
                <div className="w-4 h-4 rounded-sm shrink-0 border border-border" style={{ backgroundColor: fill.color }} />
                <HexInput value={fill.color} onChange={(v) => updateFill(i, { color: v })} />
                <ScrubInput
                  value={Math.round(fill.opacity * 100)}
                  onChange={(v) => updateFill(i, { opacity: v / 100 })}
                  suffix="%"
                  min={0}
                  max={100}
                  transparent
                  className="!w-16 !px-1"
                />
              </>
            )}
            <IconButton icon={fill.visible ? Eye : EyeOff} variant="compact" onClick={() => toggleFillVisibility(i)} />
            <IconButton icon={Minus} variant="compact" onClick={() => removeFill(i)} />
          </InputRow>
        ))}
        {fills.length === 0 && <span className="text-[10px] text-foreground-muted">No fills</span>}
      </Properties.Stack>
    </Properties.Section>
  );
}
