import { useTransform } from '../hooks/useTransform';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import { RotateCw } from 'lucide-react';
import type { ContainerSizingMode } from '@repo/engine/layout';
import type { ReactNode } from 'react';

/**
 * Sizing-mode icons inspired by Figma. Hug = corner brackets pointing inward
 * around a small rectangle (content). Fixed = a plain rectangle outline.
 */
function HugIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
      <path d="M1 3 V1 H3 M9 1 H11 V3 M11 9 V11 H9 M3 11 H1 V9" />
      <rect x="3.5" y="3.5" width="5" height="5" />
    </svg>
  );
}

function FixedIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.25">
      <rect x="1.5" y="1.5" width="9" height="9" />
    </svg>
  );
}

/**
 * Clickable sizing-mode toggle rendered inside a ScrubInput's label slot.
 * Cycles between hug and fixed; stops pointer propagation so the parent
 * label's scrub gesture never starts.
 */
function SizingToggle({ axis, mode, onCycle }: {
  axis: 'W' | 'H';
  mode: ContainerSizingMode;
  onCycle: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onCycle(); }}
      title={`${axis === 'W' ? 'Width' : 'Height'} sizing: ${mode === 'hug' ? 'Hug contents' : 'Fixed'} — click to toggle`}
      className="flex items-center justify-center w-4 h-4 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
    >
      {mode === 'hug' ? <HugIcon /> : <FixedIcon />}
    </button>
  );
}

export function TransformInputs({ nodeId }: { nodeId: string }) {
  const { x, y, width, height, rotation, isLineOrArrow, exists, setX, setY, setWidth, setHeight, setRotation } = useTransform(nodeId);
  const { hasAutoLayout, layout, setWidthSizing, setHeightSizing } = useAutoLayout(nodeId);
  if (!exists) return null;

  const widthSizing: ContainerSizingMode = layout?.widthSizing ?? 'hug';
  const heightSizing: ContainerSizingMode = layout?.heightSizing ?? 'hug';

  const wLabel = hasAutoLayout
    ? <SizingToggle axis="W" mode={widthSizing} onCycle={() => setWidthSizing(widthSizing === 'hug' ? 'fixed' : 'hug')} />
    : 'W';
  const hLabel = hasAutoLayout
    ? <SizingToggle axis="H" mode={heightSizing} onCycle={() => setHeightSizing(heightSizing === 'hug' ? 'fixed' : 'hug')} />
    : 'H';

  return (
    <Properties.Section label="Position">
      <Properties.Stack>
        <Properties.Grid>
          <ScrubInput label="X" value={x} onChange={setX} />
          <ScrubInput label="Y" value={y} onChange={setY} />
          <ScrubInput label={wLabel} value={width} onChange={setWidth} readOnly={isLineOrArrow} min={1} />
          <ScrubInput label={hLabel} value={height} onChange={setHeight} readOnly={isLineOrArrow} min={1} />
        </Properties.Grid>
        <ScrubInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix="°" />
      </Properties.Stack>
    </Properties.Section>
  );
}
