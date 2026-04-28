import { useState } from 'react';
import { parseCssShorthand } from '@repo/ui-kit/inputs/parseCssShorthand';
import { useBaseFontSize } from '@/features/variables/shared/hooks';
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

export function CornerRadiusInputs({ nodeId }: { nodeId: string }) {
  const { perCorner, values, uniformValue, hasRadius, smoothing, toggleMode, setShorthand, setCorner, setSmoothing } = useCornerRadius(nodeId);

  return (
    <Properties.Section label="Corner Radius">
      <div className="flex items-start gap-1">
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
            <CornerRadiusShorthandInput
              uniformValue={uniformValue}
              onCommit={setShorthand}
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

interface CornerRadiusShorthandInputProps {
  uniformValue: number;
  onCommit: (parsed: number[]) => void;
}

/**
 * Uniform-mode corner-radius input that accepts CSS-style shorthand. A single
 * value writes a scalar; 2/3/4 values fan out to per-corner via CSS rules
 * (TL / TR=BL / BR for 3, TL / TR / BR / BL for 4) — see expandShorthandToCorners.
 */
function CornerRadiusShorthandInput({ uniformValue, onCommit }: CornerRadiusShorthandInputProps) {
  const [baseFontSize] = useBaseFontSize();
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft ?? String(uniformValue);

  const commit = () => {
    if (draft === null) return;
    const result = parseCssShorthand(draft, { baseFontSize });
    if ('values' in result) onCommit(result.values);
    setDraft(null);
  };

  return (
    <div className="flex items-center h-7 rounded-md px-2 gap-1.5 text-[11px]"
         style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}>
      <UniformRadiusIcon />
      <input
        type="text"
        title='Corner radius shorthand — 1/2/3/4 values like "8" or "8 4"'
        value={display}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(null);
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
        className="flex-1 bg-transparent text-foreground focus:outline-none"
      />
    </div>
  );
}
