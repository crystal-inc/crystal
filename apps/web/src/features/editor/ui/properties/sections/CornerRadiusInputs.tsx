import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import {
  CornerRadiusIcon,
  UniformRadiusIcon,
  LinkCornersIcon,
  UnlinkCornersIcon,
  SmoothingIcon,
} from '@repo/ui-kit/icons';

export function CornerRadiusInputs({ nodeId }: { nodeId: string }) {
  const { perCorner, values, uniformValue, hasRadius, smoothing, toggleMode, setUniform, setCorner, setSmoothing } = useCornerRadius(nodeId);

  return (
    <Properties.Section label="Corner Radius">
      <div className="flex items-start gap-1">
        <div className="flex-1 flex flex-col gap-0.5">
          {perCorner ? (
            <Properties.Grid>
              {([
                { corner: 'tl' as const, index: 0 },
                { corner: 'tr' as const, index: 1 },
                { corner: 'bl' as const, index: 3 },
                { corner: 'br' as const, index: 2 },
              ]).map(({ corner, index }) => (
                <ScrubInput key={corner} label={<CornerRadiusIcon corner={corner} />} value={values[index]} onChange={(v) => setCorner(index, v)} min={0} />
              ))}
            </Properties.Grid>
          ) : (
            <ScrubInput label={<UniformRadiusIcon />} value={uniformValue} onChange={setUniform} min={0} />
          )}
        </div>
        <button
          type="button"
          onClick={toggleMode}
          title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
          className="flex items-center justify-center w-7 h-7 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0 mt-px"
        >
          {perCorner ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
        </button>
      </div>
      {hasRadius && (
        <ScrubInput
          label={<SmoothingIcon />}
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
