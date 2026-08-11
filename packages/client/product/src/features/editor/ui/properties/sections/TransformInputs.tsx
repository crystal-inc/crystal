import { useMemo, useState, type ReactNode } from 'react';
import { RotateCw, FlipHorizontal2, FlipVertical2 } from '@repo/ui-kit/icons';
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
import { ConstraintsMiniIcon } from './icons/ConstraintsMiniIcon';
import { ConstraintsSection } from './ConstraintsSection';
import { useConstraints } from '../hooks/useConstraints';
import type { ConstraintValue } from '@repo/engine/nodes';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { MixedValuesPopover, type MixedValueItem } from '../components/MixedValuesPopover';
import { getNodePanelPosition } from '../utils/nodePanelPosition';

/**
 * One-shot flip action button. Intentionally has NO active/toggled state —
 * flipH and flipV share the same canonical bit (`flipHorizontal`) plus a
 * rotation delta, so neither button can stand-alone-represent "is currently
 * flipped along this axis". Standard design-tool flip UX: clicking flips, visual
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
      style={{ background: 'var(--panel-input-bg)' }}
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

/**
 * The "reveal Constraints" toggle shown in the Position header. Constraints are
 * rarely changed, so the section stays hidden until this is clicked (mirrors the
 * mature-tool affordance). Its glyph is a LIVE miniature of the pin widget — it
 * shows the selection's current constraints and updates as they change. The
 * button gets a subtle accent background while the section is open.
 */
function ConstraintsToggleButton({
  open,
  onToggle,
  horizontal,
  vertical,
}: {
  open: boolean;
  onToggle: () => void;
  horizontal: ConstraintValue | undefined;
  vertical: ConstraintValue | undefined;
}): ReactNode {
  return (
    <button
      type='button'
      onClick={onToggle}
      title={open ? 'Hide constraints' : 'Show constraints'}
      aria-label='Toggle constraints'
      aria-pressed={open}
      className='flex items-center justify-center h-7 w-7 shrink-0 rounded-md transition-colors cursor-pointer hover:bg-surface-hover'
      style={open ? { background: 'color-mix(in srgb, var(--primary) 12%, transparent)' } : undefined}
    >
      <ConstraintsMiniIcon horizontal={horizontal} vertical={vertical} size={14} />
    </button>
  );
}

export function TransformInputs({ ids }: { ids: readonly string[] }) {
  const {
    x, y, width, height, rotation, isLineOrArrow, exists,
    setX, setY, setWidth, setHeight, setRotation, toggleFlipHorizontal, toggleFlipVertical,
  } = useTransform(ids);
  const { layout, setWidthSizing, setHeightSizing } = useAutoLayout(ids);
  // Constraints are rarely changed, so they hide behind a toggle beside X/Y.
  // `canConstrain` gates the toggle; the open-state is LOCAL because both the
  // toggle AND the revealed section live here — nothing to lift or prop-drill.
  const { canConstrain, horizontal: hRaw, vertical: vRaw } = useConstraints(ids);
  const constraintH = isMixed(hRaw) ? undefined : (hRaw as ConstraintValue | undefined);
  const constraintV = isMixed(vRaw) ? undefined : (vRaw as ConstraintValue | undefined);
  const [constraintsOpen, setConstraintsOpen] = useState(false);
  const firstId = ids.length === 1 ? ids[0] : undefined;
  const nodes = useSceneNodes(ids);

  // Per-node value lists for the Mixed popover. Only built when ids.length > 1
  // and the field is MIXED — empty array when not needed.
  const mixedItems = useMemo(() => {
    if (ids.length < 2) return null;
    const make = (display: (n: typeof nodes[number]) => ReactNode): MixedValueItem[] =>
      nodes.map((n) => ({ id: n.id, name: n.name, display: display(n) }));
    return {
      x: make((n) => Math.round(getNodePanelPosition(n).x)),
      y: make((n) => Math.round(getNodePanelPosition(n).y)),
      width: make((n) => Math.round(n.components.transform.width)),
      height: make((n) => Math.round(n.components.transform.height)),
      rotation: make((n) => `${Math.round(n.components.transform.rotation)}°`),
    };
  }, [ids.length, nodes]);
  const popover = (kind: keyof NonNullable<typeof mixedItems>) =>
    mixedItems ? <MixedValuesPopover items={mixedItems[kind]} /> : undefined;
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
        <Properties.Stack gap='1.5'>
          {/* X / Y share a row with the constraints toggle — clicking it reveals
              the Constraints section right below (mature-tool affordance). */}
          <Properties.Field
            gutter={
              canConstrain ? (
                <ConstraintsToggleButton
                  open={constraintsOpen}
                  onToggle={() => setConstraintsOpen((o) => !o)}
                  horizontal={constraintH}
                  vertical={constraintV}
                />
              ) : undefined
            }
          >
            <Properties.Grid>
              <PropertyInput
                liveEditKind='local-transform'
                nodeId={firstId}
                target={{ kind: 'transform', field: 'x' }}
                label='X'
                value={valueOrFallback<number>(x, 0)}
                onChange={setX}
                mixed={isMixed(x)}
                mixedDetails={popover('x')}
              />
              <PropertyInput
                liveEditKind='local-transform'
                nodeId={firstId}
                target={{ kind: 'transform', field: 'y' }}
                label='Y'
                value={valueOrFallback<number>(y, 0)}
                onChange={setY}
                mixed={isMixed(y)}
                mixedDetails={popover('y')}
              />
            </Properties.Grid>
          </Properties.Field>
          {/* Revealed by the toggle beside X / Y — sits directly under them, and
              reserves the same gutter margin as every other row (Field). */}
          {constraintsOpen && (
            <Properties.Field>
              <ConstraintsSection ids={ids} />
            </Properties.Field>
          )}
          <Properties.Field>
            <Properties.Grid>
              <PropertyInput
                liveEditKind='local-transform'
                label={<RotateCw size={12} />}
                ariaLabel='Rotation'
                value={valueOrFallback<number>(rotation, 0)}
                onChange={setRotation}
                suffix='°'
                mixed={isMixed(rotation)}
                mixedDetails={popover('rotation')}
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
          </Properties.Field>
        </Properties.Stack>
      </Properties.Section>
      <Properties.Section label='Layout'>
        <Properties.Stack>
          {supportsAutoLayout && (
            <div className='mb-2'>
              <AutoLayoutModeSelector ids={layoutModeIds} />
            </div>
          )}
          <div className={supportsAutoLayout ? 'mb-2' : undefined}>
            <Properties.Field>
              <Properties.Grid>
                <PropertyInput
                  liveEditKind='local-transform'
                  nodeId={firstId}
                  target={{ kind: 'transform', field: 'width' }}
                  label={wLabel}
                  value={valueOrFallback<number>(width, 0)}
                  onChange={setWidth}
                  readOnly={isLineOrArrow}
                  min={1}
                  mixed={isMixed(width)}
                  mixedDetails={popover('width')}
                />
                <PropertyInput
                  liveEditKind='local-transform'
                  nodeId={firstId}
                  target={{ kind: 'transform', field: 'height' }}
                  label={hLabel}
                  value={valueOrFallback<number>(height, 0)}
                  onChange={setHeight}
                  readOnly={isLineOrArrow}
                  min={1}
                  mixed={isMixed(height)}
                  mixedDetails={popover('height')}
                />
              </Properties.Grid>
            </Properties.Field>
          </div>
          {supportsAutoLayout && <AutoLayoutDetails ids={layoutModeIds} />}
        </Properties.Stack>
      </Properties.Section>
    </>
  );
}
