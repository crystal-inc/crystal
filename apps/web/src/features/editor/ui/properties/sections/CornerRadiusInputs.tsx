import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import {
  CornerRadiusIcon,
  UniformRadiusIcon,
  LinkCornersIcon,
  UnlinkCornersIcon,
  SmoothingIcon,
} from '@repo/ui-kit/icons';

export function CornerRadiusInputs({ ids }: { ids: readonly string[] }) {
  const {
    perCorner, values, uniformValue, hasRadius, smoothing,
    toggleMode, setUniform, setCorner, setSmoothing,
  } = useCornerRadius(ids);
  const nodeId = ids.length === 1 ? ids[0] : undefined;

  return (
    <Properties.Section label="Corner Radius">
      <div className="flex items-start gap-0.5">
        <div className="flex-1 flex flex-col gap-0.5">
          {perCorner ? (
            <Properties.Grid>
              {([
                { corner: 'tl' as const, field: 'topLeft' as const, index: 0 },
                { corner: 'tr' as const, field: 'topRight' as const, index: 1 },
                { corner: 'bl' as const, field: 'bottomLeft' as const, index: 3 },
                { corner: 'br' as const, field: 'bottomRight' as const, index: 2 },
              ]).map(({ corner, field, index }) => (
                <PropertyInput
                  key={corner}
                  nodeId={nodeId}
                  target={{ kind: 'cornerRadius', field }}
                  label={<CornerRadiusIcon corner={corner} />}
                  value={values[index]}
                  onChange={(v) => setCorner(index, v)}
                  min={0}
                />
              ))}
            </Properties.Grid>
          ) : (
            <PropertyInput
              nodeId={nodeId}
              target={{ kind: 'cornerRadius', field: 'all' }}
              label={<UniformRadiusIcon />}
              value={uniformValue}
              onChange={setUniform}
              min={0}
            />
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
        <PropertyInput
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
