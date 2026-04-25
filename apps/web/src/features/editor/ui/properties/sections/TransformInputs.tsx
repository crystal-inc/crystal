import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import type { ContainerSizingMode } from '@repo/engine/layout';
import { useTransform } from '../hooks/useTransform';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { HugIcon } from './icons/HugIcon';
import { FixedIcon } from './icons/FixedIcon';

/**
 * Clickable sizing-mode toggle rendered inside a ScrubInput's label slot.
 * Cycles between hug and fixed; stops pointer propagation so the parent
 * label's scrub gesture never starts.
 */
function SizingToggle({
  axis,
  mode,
  onCycle,
}: {
  axis: 'W' | 'H';
  mode: ContainerSizingMode;
  onCycle: () => void;
}): ReactNode {
  return (
    <button
      type='button'
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onCycle();
      }}
      title={`${axis === 'W' ? 'Width' : 'Height'} sizing: ${
        mode === 'hug' ? 'Hug contents' : 'Fixed'
      } — click to toggle`}
      className='flex items-center justify-center w-4 h-4 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer'
    >
      {mode === 'hug' ? <HugIcon /> : <FixedIcon />}
    </button>
  );
}

export function TransformInputs({ nodeId }: { nodeId: string }) {
  const { x, y, width, height, rotation, isLineOrArrow, exists, setX, setY, setWidth, setHeight, setRotation } =
    useTransform(nodeId);
  const { hasAutoLayout, layout, setWidthSizing, setHeightSizing } = useAutoLayout(nodeId);
  if (!exists) return null;

  const widthSizing: ContainerSizingMode = layout?.widthSizing ?? 'hug';
  const heightSizing: ContainerSizingMode = layout?.heightSizing ?? 'hug';

  const wLabel = hasAutoLayout ? (
    <SizingToggle
      axis='W'
      mode={widthSizing}
      onCycle={() => setWidthSizing(widthSizing === 'hug' ? 'fixed' : 'hug')}
    />
  ) : (
    'W'
  );
  const hLabel = hasAutoLayout ? (
    <SizingToggle
      axis='H'
      mode={heightSizing}
      onCycle={() => setHeightSizing(heightSizing === 'hug' ? 'fixed' : 'hug')}
    />
  ) : (
    'H'
  );

  return (
    <Properties.Section label='Position'>
      <Properties.Stack>
        <Properties.Grid>
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'x' }} label='X' value={x} onChange={setX} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'y' }} label='Y' value={y} onChange={setY} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'width' }} label={wLabel} value={width} onChange={setWidth} readOnly={isLineOrArrow} min={1} />
          <PropertyInput nodeId={nodeId} target={{ kind: 'transform', field: 'height' }} label={hLabel} value={height} onChange={setHeight} readOnly={isLineOrArrow} min={1} />
        </Properties.Grid>
        <PropertyInput label={<RotateCw size={12} />} value={rotation} onChange={setRotation} suffix='°' />
      </Properties.Stack>
    </Properties.Section>
  );
}
