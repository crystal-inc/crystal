import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { RectangleHorizontal } from 'lucide-react';

export function CornerRadiusInputs({ nodeId }: { nodeId: string }) {
  const { perCorner, values, uniformValue, toggleMode, setUniform, setCorner } = useCornerRadius(nodeId);

  return (
    <Properties.Section label="Corner Radius">
      <div className="flex items-start gap-1">
        <div className="flex-1 flex flex-col gap-0.5">
          {perCorner ? (
            <Properties.Grid>
              {/* Data order: [TL=0, TR=1, BR=2, BL=3]. Visual grid: TL TR / BL BR */}
              {([
                { label: 'TL', index: 0 },
                { label: 'TR', index: 1 },
                { label: 'BL', index: 3 },
                { label: 'BR', index: 2 },
              ] as const).map(({ label, index }) => (
                <ScrubInput key={label} label={label} value={values[index]} onChange={(v) => setCorner(index, v)} min={0} />
              ))}
            </Properties.Grid>
          ) : (
            <ScrubInput label={
              <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M5 20V8a4 4 0 0 1 4-4h12" />
              </svg>
            } value={uniformValue} onChange={setUniform} min={0} />
          )}
        </div>
        <IconButton
          icon={RectangleHorizontal}
          variant="compact"
          size={12}
          onClick={toggleMode}
          title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
        />
      </div>
    </Properties.Section>
  );
}
