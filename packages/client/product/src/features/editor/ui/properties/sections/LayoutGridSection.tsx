import { useState } from 'react';
import { Eye, EyeOff, X } from '@repo/ui-kit/icons';
import type {
  LayoutGrid,
  LayoutGridAlignment,
  LayoutGridPattern,
} from '@repo/engine/nodes';
import type { RGBA } from '@repo/paint';
import { PropertySelect } from '../components/PropertySelect';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import { ColorSwatch } from '@repo/ui-kit/color';
import { OverlayPortal, useOverlay } from '@repo/ui-kit/overlays';
import {
  EditorColorPickerPopover,
  RGBA_COLOR_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { useLayoutGrids } from '../hooks/useLayoutGrids';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

const PATTERN_OPTIONS: { value: LayoutGridPattern; label: string }[] = [
  { value: 'columns', label: 'Columns' },
  { value: 'rows', label: 'Rows' },
  { value: 'grid', label: 'Grid' },
];

const ALIGN_OPTIONS: { value: LayoutGridAlignment; label: string }[] = [
  { value: 'stretch', label: 'Stretch' },
  { value: 'min', label: 'Start' },
  { value: 'center', label: 'Center' },
  { value: 'max', label: 'End' },
];

/**
 * The Layout-grid authoring section — a frame-level column / row / uniform-grid
 * overlay (a design aid; the same concept surfaces as board "guides" on some
 * hosts). Self-gates via `useLayoutGrids().canEditGrids` (containers only). Grids are
 * STORED + AUTHORED here; they are not DRAWN on the canvas yet — the overlay
 * chrome is the L2b render-core follow-up.
 */
export function LayoutGridSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    canEditGrids,
    grids,
    addGrid,
    updateGrid,
    removeGrid,
    toggleGridVisible,
  } = useLayoutGrids(selection.targets);
  const [showPicker, setShowPicker] = useState(false);
  const [triggerEl, setTriggerEl] = useState<HTMLDivElement | null>(null);

  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: showPicker,
    onOpenChange: (o) => {
      if (!o) setShowPicker(false);
    },
    anchor: triggerEl,
    placement: 'bottom-end',
    role: 'menu',
  });

  // Self-gate (frame-level overlay): only for a container node (frame / section).
  if (!canEditGrids) return null;

  return (
    <Properties.Section
      label='Layout grid'
      showDisclosure={grids.length > 0}
      empty={grids.length === 0}
      action={
        <div className='relative' ref={setTriggerEl}>
          <SectionAddButton
            label='Add grid'
            onClick={() => setShowPicker((v) => !v)}
          />
          {showPicker && (
            <OverlayPortal nodeId={nodeId}>
              <div
                ref={setFloating}
                {...getFloatingProps()}
                className='z-50 rounded shadow-lg py-1 min-w-[120px]'
                style={{
                  ...floatingStyles,
                  background: 'var(--panel-bg)',
                  border: '0.5px solid var(--panel-separator)',
                }}
              >
                {PATTERN_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type='button'
                    onClick={() => {
                      addGrid(opt.value);
                      setShowPicker(false);
                    }}
                    className='w-full text-left px-3 py-1.5 text-label text-foreground-secondary hover:text-foreground transition-colors cursor-pointer'
                    style={{ background: 'transparent' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </OverlayPortal>
          )}
        </div>
      }
    >
      <Properties.Stack gap='1.5'>
        {grids.map((grid, i) => (
          <GridRow
            key={i}
            grid={grid}
            onUpdate={(patch) => updateGrid(i, patch)}
            onRemove={() => removeGrid(i)}
            onToggleVisible={() => toggleGridVisible(i)}
          />
        ))}
      </Properties.Stack>
    </Properties.Section>
  );
}

function GridRow({
  grid,
  onUpdate,
  onRemove,
  onToggleVisible,
}: {
  grid: LayoutGrid;
  onUpdate: (patch: Partial<LayoutGrid>) => void;
  onRemove: () => void;
  onToggleVisible: () => void;
}) {
  const isUniform = grid.pattern === 'grid';

  return (
    <Properties.Stack gap='1.5'>
      <Properties.Field
        gutter={
          <>
            <IconButton
              icon={grid.visible ? Eye : EyeOff}
              variant='compact'
              tooltip={grid.visible ? 'Hide grid' : 'Show grid'}
              onClick={onToggleVisible}
            />
            <IconButton
              icon={X}
              variant='compact'
              tooltip='Remove grid'
              onClick={onRemove}
            />
          </>
        }
      >
        <PropertySelect
          aria-label='Grid pattern'
          value={grid.pattern}
          onChange={(v) => onUpdate({ pattern: v as LayoutGridPattern })}
          options={PATTERN_OPTIONS}
        />
      </Properties.Field>

      {isUniform ? (
        <Properties.Field>
          <Properties.Grid>
            <PropertyInput
              ariaLabel='Size'
              label='Size'
              value={grid.size}
              min={1}
              onChange={(v) => onUpdate({ size: v })}
            />
            <GridColorControl
              color={grid.color}
              onChange={(color) => onUpdate({ color })}
            />
          </Properties.Grid>
        </Properties.Field>
      ) : (
        <>
          <Properties.Field>
            <Properties.Grid>
              <PropertyInput
                ariaLabel='Count'
                label='Count'
                value={grid.count}
                min={1}
                onChange={(v) => onUpdate({ count: v })}
              />
              <PropertyInput
                ariaLabel='Size'
                label='Size'
                value={grid.size}
                min={0}
                onChange={(v) => onUpdate({ size: v })}
              />
              <PropertyInput
                ariaLabel='Gutter'
                label='Gutter'
                value={grid.gutter}
                min={0}
                onChange={(v) => onUpdate({ gutter: v })}
              />
              <PropertyInput
                ariaLabel='Margin'
                label='Margin'
                value={grid.margin}
                min={0}
                onChange={(v) => onUpdate({ margin: v })}
              />
            </Properties.Grid>
          </Properties.Field>
          <Properties.Field>
            <div className='flex items-center gap-1.5'>
              <div className='flex-1'>
                <PropertySelect
                  aria-label='Grid alignment'
                  value={grid.alignment}
                  onChange={(v) =>
                    onUpdate({ alignment: v as LayoutGridAlignment })
                  }
                  options={ALIGN_OPTIONS}
                />
              </div>
              <GridColorControl
                color={grid.color}
                onChange={(color) => onUpdate({ color })}
              />
            </div>
          </Properties.Field>
        </>
      )}
    </Properties.Stack>
  );
}

/** A plain color swatch → picker for the grid tint (no token binding on grids). */
function GridColorControl({
  color,
  onChange,
}: {
  color: RGBA;
  onChange: (color: RGBA) => void;
}) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        type='button'
        aria-label='Edit layout grid color'
        className='flex shrink-0'
        onClick={(event) => setAnchorElement(event.currentTarget)}
      >
        <ColorSwatch paint={{ type: 'solid', color }} size={18} />
      </button>
      {anchorElement && (
        <EditorColorPickerPopover
          anchorElement={anchorElement}
          paint={{ type: 'solid', color }}
          opacity={1}
          capabilities={RGBA_COLOR_PICKER}
          onChange={(paint) => {
            if (paint.type === 'solid') onChange(paint.color);
          }}
          onClose={() => setAnchorElement(null)}
        />
      )}
    </>
  );
}
