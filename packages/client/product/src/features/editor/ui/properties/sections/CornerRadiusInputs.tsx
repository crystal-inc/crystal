import { useRef, useState } from 'react';
import { useCornerRadius } from '../hooks/useCornerRadius';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import {
  CornerRadiusIcon,
  UniformRadiusIcon,
  LinkCornersIcon,
  UnlinkCornersIcon,
  SmoothingIcon,
} from '@repo/ui-kit/icons';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

export function CornerRadiusInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    perCorner,
    supportsPerCorner,
    values,
    uniformValue,
    hasRadius,
    smoothing,
    toggleMode,
    setUniform,
    setCorner,
    setSmoothing,
  } = useCornerRadius(selection.targets);
  const nodeId = selection.bindingNodeId;
  // Radial shapes (polygon/star) are uniform-radius-only — never show the
  // per-corner grid or the link/unlink toggle for them (per-corner values would
  // silently drop all rounding in the kernel).
  const showPerCorner = perCorner && supportsPerCorner;

  // The smoothing slider stays revealed once opened — independent of its value
  // — so dragging to 0 doesn't collapse it. A non-zero stored value also keeps
  // it open. Reset the manual-open flag when the selection changes (render-time
  // pattern, no effect).
  const [showSmoothing, setShowSmoothing] = useState(false);
  const [showRadiusEditor, setShowRadiusEditor] = useState(hasRadius);
  const idsKey = selection.key;
  const [prevIdsKey, setPrevIdsKey] = useState(idsKey);
  if (idsKey !== prevIdsKey) {
    setPrevIdsKey(idsKey);
    setShowSmoothing(false);
    setShowRadiusEditor(hasRadius);
  }
  const smoothingVisible = showSmoothing || smoothing > 0;
  const radiusVisible = hasRadius || showRadiusEditor;

  const toggleSmoothing = () => {
    if (smoothingVisible) {
      setShowSmoothing(false);
      if (smoothing > 0) setSmoothing(0);
    } else {
      setShowSmoothing(true);
    }
  };

  const cornerActions =
    hasRadius || supportsPerCorner ? (
      <div
        data-corner-radius-actions=''
        className='flex shrink-0 overflow-hidden rounded-md [&>button+button]:border-l [&>button+button]:border-[var(--panel-separator)]'
        style={{ background: 'var(--panel-input-bg)' }}
      >
        {hasRadius && (
          <button
            type='button'
            onClick={toggleSmoothing}
            title={
              smoothingVisible ? 'Remove corner smoothing' : 'Corner smoothing'
            }
            aria-pressed={smoothingVisible}
            className={`flex size-7 shrink-0 cursor-pointer items-center justify-center transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)] ${
              smoothingVisible
                ? 'bg-[var(--panel-bg)] text-foreground ring-1 ring-inset ring-[var(--panel-border)]'
                : 'text-foreground-muted'
            }`}
          >
            <SmoothingIcon />
          </button>
        )}
        {supportsPerCorner && (
          <button
            type='button'
            onClick={toggleMode}
            title={perCorner ? 'Uniform radius' : 'Per-corner radius'}
            className='flex size-7 shrink-0 cursor-pointer items-center justify-center text-foreground-muted transition-colors hover:bg-[var(--panel-bg)] hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-[var(--panel-border)]'
          >
            {perCorner ? <LinkCornersIcon /> : <UnlinkCornersIcon />}
          </button>
        )}
      </div>
    ) : undefined;

  return (
    <Properties.Section
      label='Corner Radius'
      showDisclosure={radiusVisible}
      empty={!radiusVisible}
      action={
        selection.targets.length >= 1 && !radiusVisible ? (
          <SectionAddButton
            label='Add corner radius'
            onClick={() => setShowRadiusEditor(true)}
          />
        ) : null
      }
    >
      <Properties.Field className='!items-start' gutter={cornerActions}>
        <div className='flex flex-col gap-0.5'>
          {showPerCorner ? (
            <Properties.Grid>
              {[
                {
                  iconCorner: 'tl' as const,
                  field: 'topLeft' as const,
                  name: 'Corner radius top left',
                },
                {
                  iconCorner: 'tr' as const,
                  field: 'topRight' as const,
                  name: 'Corner radius top right',
                },
                {
                  iconCorner: 'bl' as const,
                  field: 'bottomLeft' as const,
                  name: 'Corner radius bottom left',
                },
                {
                  iconCorner: 'br' as const,
                  field: 'bottomRight' as const,
                  name: 'Corner radius bottom right',
                },
              ].map(({ iconCorner, field, name }) => (
                <PropertyInput
                  key={field}
                  nodeId={nodeId}
                  target={{ kind: 'cornerRadius', field }}
                  label={<CornerRadiusIcon corner={iconCorner} />}
                  // The label is a corner glyph, so the name has to be carried
                  // here — otherwise the field is nameless and its Token-binding
                  // readout falls back to `cornerRadius:topLeft`. Qualified after
                  // the property, like the uniform field's `Corner radius` and
                  // the per-side `Stroke 1 width top` next door.
                  ariaLabel={name}
                  value={values[field]}
                  onChange={(v) => setCorner(field, v)}
                  min={0}
                />
              ))}
            </Properties.Grid>
          ) : (
            <PropertyInput
              nodeId={nodeId}
              target={{ kind: 'cornerRadius', field: 'all' }}
              label={<UniformRadiusIcon />}
              ariaLabel='Corner radius'
              value={uniformValue}
              onChange={setUniform}
              min={0}
            />
          )}
        </div>
      </Properties.Field>
      {hasRadius && smoothingVisible && (
        <SmoothingSlider
          value={Math.round(smoothing * 100)}
          onChange={setSmoothing}
        />
      )}
    </Properties.Section>
  );
}

const IOS_SMOOTHING = 60;

/** Corner-smoothing slider (0–100%) with an "iOS" marker at the 60% preset. */
function SmoothingSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const setFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pct = Math.round(
      Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * 100,
    );
    onChange(pct);
  };

  return (
    <div className='px-1 pt-3'>
      <div className='mb-2 flex items-center justify-between'>
        <span className='text-label text-foreground-muted'>Smoothing</span>
        <span className='text-label tabular-nums text-foreground'>
          {value}%
        </span>
      </div>

      <div
        ref={trackRef}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) setFromClientX(e.clientX);
        }}
        className='relative flex h-4 cursor-pointer touch-none items-center'
      >
        <div className='h-1 w-full rounded-full bg-foreground/10' />
        <div
          className='absolute h-1 rounded-full bg-foreground/60'
          style={{ width: `${value}%` }}
        />
        <div
          className='pointer-events-none absolute h-2.5 w-px -translate-x-1/2 bg-foreground/25'
          style={{ left: `${IOS_SMOOTHING}%` }}
        />
        <div
          className='pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow ring-1 ring-foreground/10'
          style={{ left: `${value}%` }}
        />
      </div>

      <div className='relative mt-1 h-3'>
        <span
          className='absolute -translate-x-1/2 text-caption font-medium text-foreground-muted'
          style={{ left: `${IOS_SMOOTHING}%` }}
        >
          iOS
        </span>
      </div>
    </div>
  );
}
