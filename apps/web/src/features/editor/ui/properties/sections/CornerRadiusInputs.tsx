import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { RectangleHorizontal } from 'lucide-react';

export function CornerRadiusInputs({ nodeId }: { nodeId: string }) {
  const { perCorner, values, uniformValue, hasRadius, smoothing, toggleMode, setUniform, setCorner, setSmoothing } = useCornerRadius(nodeId);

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
            <ScrubInput label="⌜" value={uniformValue} onChange={setUniform} min={0} />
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
      {hasRadius && (
        <ScrubInput
          label="S"
          value={Math.round(smoothing * 100)}
          onChange={setSmoothing}
          min={0}
          max={100}
          suffix="%"
        />
      )}
    </Properties.Section>
  );
}
