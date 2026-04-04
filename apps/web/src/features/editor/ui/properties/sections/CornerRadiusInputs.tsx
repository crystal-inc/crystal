import type { JSX } from 'react';
import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';

function CornerIcon({ corner }: { corner: 'tl' | 'tr' | 'bl' | 'br' }): JSX.Element {
  const paths: Record<string, string> = {
    tl: 'M4 20V10a6 6 0 0 1 6-6h10',
    tr: 'M20 20V10a6 6 0 0 0-6-6H4',
    bl: 'M4 4v10a6 6 0 0 0 6 6h10',
    br: 'M20 4v10a6 6 0 0 1-6 6H4',
  }
  return (
    <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
      <path d={paths[corner]} />
    </svg>
  )
}

function UniformIcon(): JSX.Element {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      <path d="M5 20V8a4 4 0 0 1 4-4h12" />
    </svg>
  )
}

function ToggleIcon({ perCorner }: { perCorner: boolean }): JSX.Element {
  if (perCorner) {
    // Show "link" icon — merge corners back to uniform
    return (
      <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="4" />
      </svg>
    )
  }
  // Show "unlink" icon — split to per-corner
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    </svg>
  )
}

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
                <ScrubInput key={corner} label={<CornerIcon corner={corner} />} value={values[index]} onChange={(v) => setCorner(index, v)} min={0} />
              ))}
            </Properties.Grid>
          ) : (
            <ScrubInput label={<UniformIcon />} value={uniformValue} onChange={setUniform} min={0} />
          )}
        </div>
        <button
          type="button"
          onClick={toggleMode}
          title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
          className="flex items-center justify-center w-7 h-7 rounded-md text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer shrink-0 mt-px"
        >
          <ToggleIcon perCorner={perCorner} />
        </button>
      </div>
      {hasRadius && (
        <ScrubInput
          label={
            <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="M12 3c-5 0-9 4-9 9s4 9 9 9" />
              <path d="M12 3c5 0 9 4 9 9" />
            </svg>
          }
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
