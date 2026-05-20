import { useMemo, type ReactNode } from 'react';
import { RotateCw, FlipHorizontal2, FlipVertical2 } from 'lucide-react';
import type { ContainerSizingMode } from '@repo/engine/layout';
import { getAutoLayoutConfigByType } from '@repo/engine/nodes';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useTransform } from '../hooks/useTransform';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { AutoLayoutModeSelector, AutoLayoutDetails } from './AutoLayoutSection';
import { HugIcon } from './icons/HugIcon';
import { FixedIcon } from './icons/FixedIcon';
import { valueOrFallback } from '@/features/editor/core/utils/mixed';

/**
 * One-shot flip action button. Intentionally has NO active/toggled state —
 * flipH and flipV share the same canonical bit (`flipHorizontal`) plus a
 * rotation delta, so neither button can stand-alone-represent "is currently
 * flipped along this axis". Matches Figma's flip UX: clicking flips, visual
 * feedback comes from the canvas + rotation field, not from the button.
 */
function FlipButton({
  onClick,
  title,
  icon,
}: {
  onClick: () => void;
  title: string;
  icon: ReactNode;
}): ReactNode {
  return (
    <button
      type='button'
      onClick={onClick}
      onContextMenu={(e) => e.preventDefault()}
      title={title}
      className='flex-1 flex items-center justify-center h-7 rounded-md transition-colors cursor-pointer text-foreground-muted hover:text-foreground hover:bg-surface-hover'
      style={{ background: 'var(--panel-input-bg)', border: '0.5px solid rgba(0,0,0,0.03)' }}
    >
      {icon}
    </button>
  );
}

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

export function TransformInputs({ ids }: { ids: readonly string[] }) {
  const {
    x, y, width, height, rotation, isLineOrArrow, exists,
    setX, setY, setWidth, setHeight, setRotation, toggleFlipHorizontal, toggleFlipVertical,
  } = useTransform(ids);
  const { layout, setWidthSizing, setHeightSizing } = useAutoLayout(ids);
  const firstId = ids.length === 1 ? ids[0] : undefined;
  const firstNodeType = useSceneStore((s) =>
    firstId ? s.getNode(firstId)?.type : undefined,
  );
  // useMemo derives the stable singleton-or-empty `ids` for nested compound
  // controls; outside scope: this is purely passthrough.
  const layoutModeIds = useMemo<readonly string[]>(() => ids, [ids]);
  if (!exists) return null;

  const supportsAutoLayout = firstNodeType
    ? getAutoLayoutConfigByType(firstNodeType).hosts
    : false;

  const wLabel = layout ? (
    <SizingToggle
      axis='W'
      mode={layout.widthSizing}
      onCycle={() => setWidthSizing(layout.widthSizing === 'hug' ? 'fixed' : 'hug')}
    />
  ) : (
    'W'
  );
  const hLabel = layout ? (
    <SizingToggle
      axis='H'
      mode={layout.heightSizing}
      onCycle={() => setHeightSizing(layout.heightSizing === 'hug' ? 'fixed' : 'hug')}
    />
  ) : (
    'H'
  );

  return (
    <>
      <Properties.Section label='Position'>
        <Properties.Grid>
          <PropertyInput
            nodeId={firstId}
            target={{ kind: 'transform', field: 'x' }}
            label='X'
            value={valueOrFallback<number>(x, 0)}
            onChange={setX}
          />
          <PropertyInput
            nodeId={firstId}
            target={{ kind: 'transform', field: 'y' }}
            label='Y'
            value={valueOrFallback<number>(y, 0)}
            onChange={setY}
          />
          <PropertyInput
            label={<RotateCw size={12} />}
            value={valueOrFallback<number>(rotation, 0)}
            onChange={setRotation}
            suffix='°'
          />
          <div className='flex items-center gap-0.5'>
            <FlipButton
              onClick={toggleFlipHorizontal}
              title='Flip horizontal'
              icon={<FlipHorizontal2 size={14} />}
            />
            <FlipButton
              onClick={toggleFlipVertical}
              title='Flip vertical'
              icon={<FlipVertical2 size={14} />}
            />
          </div>
        </Properties.Grid>
      </Properties.Section>
      <Properties.Section label='Layout'>
        <Properties.Stack>
          {supportsAutoLayout && (
            <div className='mb-2'>
              <AutoLayoutModeSelector ids={layoutModeIds} />
            </div>
          )}
          <div className={supportsAutoLayout ? 'mb-2' : undefined}>
            <Properties.Grid>
              <PropertyInput
                nodeId={firstId}
                target={{ kind: 'transform', field: 'width' }}
                label={wLabel}
                value={valueOrFallback<number>(width, 0)}
                onChange={setWidth}
                readOnly={isLineOrArrow}
                min={1}
              />
              <PropertyInput
                nodeId={firstId}
                target={{ kind: 'transform', field: 'height' }}
                label={hLabel}
                value={valueOrFallback<number>(height, 0)}
                onChange={setHeight}
                readOnly={isLineOrArrow}
                min={1}
              />
            </Properties.Grid>
          </div>
          {supportsAutoLayout && <AutoLayoutDetails ids={layoutModeIds} />}
        </Properties.Stack>
      </Properties.Section>
    </>
  );
}
