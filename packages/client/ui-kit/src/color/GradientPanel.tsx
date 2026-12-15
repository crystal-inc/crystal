import { useCallback } from 'react';
import { useOwnedKeyDown } from '@repo/shared/react';
import {
  cssDegreesFromModelAngle,
  modelAngleFromCssDegrees,
  rgbaToHsva,
  hsvaToRgba,
  type GradientPaint,
  type GradientTransform,
  type ColorStop,
  type HSVA,
  type RGBA,
} from '@repo/paint';
import { GradientStopBar } from './GradientStopBar';
import { SaturationBrightnessArea } from './SaturationBrightnessArea';
import { HueSlider } from './HueSlider';
import { AlphaSlider } from './AlphaSlider';
import { ColorInputs } from './ColorInputs';
import { DocumentColorSwatches } from './DocumentColorSwatches';
import { HUE_CYCLE_DEGREES } from './metrics';
import { PaintTypeSelect } from './PaintTypeSelect';
import type { ColorPickerCapabilities } from './types';

/**
 * A rotation (degrees, about the normalized box centre) → the 2×3 gradient
 * `transform`: the minimum-viable authoring of P4's affine on EVERY gradient
 * kind (radial / angular / diamond have no `angle` field, so this is their only
 * rotate control; for linear it composes on top of the axis). `T = translate(c)
 * · R(deg) · translate(-c)` with `c = (0.5, 0.5)`. `0°` maps back to `undefined`
 * (axis-aligned), keeping a non-rotated gradient's model clean. Full on-canvas
 * handles that also express shear/scale are the richer follow-up.
 */
export function rotationToGradientTransform(
  deg: number,
): GradientTransform | undefined {
  const norm =
    ((deg % HUE_CYCLE_DEGREES) + HUE_CYCLE_DEGREES) % HUE_CYCLE_DEGREES;
  if (norm === 0) return undefined;
  const rad = (norm * Math.PI) / (HUE_CYCLE_DEGREES / 2);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    cos,
    -sin,
    0.5 - 0.5 * (cos - sin),
    sin,
    cos,
    0.5 - 0.5 * (sin + cos),
  ];
}

/** Read the rotation (degrees, 0–359) back from a transform's linear part. */
export function rotationFromGradientTransform(
  transform: GradientTransform | undefined,
): number {
  if (!transform) return 0;
  const deg =
    (Math.atan2(transform[3], transform[0]) * (HUE_CYCLE_DEGREES / 2)) /
    Math.PI;
  return Math.round(
    ((deg % HUE_CYCLE_DEGREES) + HUE_CYCLE_DEGREES) % HUE_CYCLE_DEGREES,
  );
}

interface GradientPanelProps {
  paint: GradientPaint;
  selectedStopId: string | undefined;
  deletionDisabled?: boolean;
  capabilities: ColorPickerCapabilities;
  menuZIndex?: number;
  onTypeChange: (type: GradientPaint['type']) => void;
  onChange: (paint: GradientPaint) => void;
  documentColors?: readonly RGBA[];
  onSelectedStopChange: (stopId: string) => void;
  /** Threaded onto every drag surface (stop bar + stop-color SB/Hue/Alpha) so a
   *  drag on any of them opens ONE batch-on-release write session upstream. */
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

export function GradientPanel({
  paint,
  selectedStopId,
  deletionDisabled = false,
  capabilities,
  menuZIndex,
  onTypeChange,
  onChange,
  documentColors = [],
  onSelectedStopChange,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: GradientPanelProps) {
  const currentStop =
    paint.stops.find((stop) => stop.id === selectedStopId) ?? paint.stops[0]!;
  const stopHsva = rgbaToHsva(currentStop.color);

  const handleStopsChange = useCallback(
    (stops: ColorStop[]) => {
      onChange({ ...paint, stops } as GradientPaint);
    },
    [paint, onChange],
  );

  const handleStopColorChange = useCallback(
    (color: RGBA) => {
      const newStops = paint.stops.map((stop) =>
        stop.id === currentStop.id ? { ...stop, color } : stop,
      );
      onChange({ ...paint, stops: newStops } as GradientPaint);
    },
    [paint, currentStop.id, onChange],
  );

  const handleStopHsvaChange = useCallback(
    (hsva: HSVA) => handleStopColorChange(hsvaToRgba(hsva)),
    [handleStopColorChange],
  );

  const removeStop = useCallback(
    (stopId: string) => {
      if (deletionDisabled || paint.stops.length <= 1) return;
      const index = paint.stops.findIndex((stop) => stop.id === stopId);
      if (index < 0) return;
      const next = paint.stops.filter((stop) => stop.id !== stopId);
      handleStopsChange(next);
      onSelectedStopChange(next[Math.min(index, next.length - 1)]!.id);
    },
    [deletionDisabled, paint.stops, handleStopsChange, onSelectedStopChange],
  );

  useOwnedKeyDown(
    useCallback(
      (event: KeyboardEvent) => {
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          (event.key !== 'Backspace' && event.key !== 'Delete')
        )
          return null;
        return () => removeStop(currentStop.id);
      },
      [currentStop.id, removeStop],
    ),
  );

  // The Angle field speaks CSS degrees (0 = toward the top, clockwise);
  // the paint keeps its model angle.
  const handleAngleChange = useCallback(
    (degrees: number) => {
      if ('angle' in paint)
        onChange({
          ...paint,
          angle: modelAngleFromCssDegrees(paint.type, degrees),
        } as GradientPaint);
    },
    [paint, onChange],
  );

  const handleRotateChange = useCallback(
    (deg: number) => {
      const transform = rotationToGradientTransform(deg);
      // Replace the whole paint (transform present, or omitted when 0 → axis-
      // aligned); the fill/stroke update path persists the paint as one field.
      const next = { ...paint } as GradientPaint;
      if (transform) next.transform = transform;
      else delete next.transform;
      onChange(next);
    },
    [paint, onChange],
  );

  return (
    <div className='flex flex-col gap-2'>
      <PaintTypeSelect
        paint={paint}
        capabilities={capabilities}
        menuZIndex={menuZIndex}
        onChange={onTypeChange}
      />
      <GradientStopBar
        stops={paint.stops}
        selectedId={currentStop.id}
        onChange={handleStopsChange}
        onSelectStop={onSelectedStopChange}
        onRemoveStop={removeStop}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />

      {'angle' in paint && (
        <label className='flex items-center gap-2'>
          <span className='w-10 text-caption text-foreground-muted'>Angle</span>
          <input
            type='number'
            className='h-7 min-w-0 flex-1 rounded-md px-2 text-right text-label text-foreground outline-none focus:ring-1 focus:ring-foreground'
            style={{ background: 'var(--panel-input-bg)' }}
            value={Math.round(
              cssDegreesFromModelAngle(paint.type, paint.angle),
            )}
            onChange={(e) => handleAngleChange(Number(e.target.value))}
            min={0}
            max={HUE_CYCLE_DEGREES}
          />
        </label>
      )}

      {/* Rotation → the 2×3 `transform` (P4). Shown ONLY for gradient kinds with
          no native `angle` (radial + diamond): it's their sole rotate control.
          Linear + angular rotate via their own `Angle` field above, so showing
          Rotate too would be a redundant second rotation control. Wrapped in a
          <label> so the input has an accessible name (no test-only props). */}
      {!('angle' in paint) && (
        <label className='flex items-center gap-2'>
          <span className='w-10 text-caption text-foreground-muted'>
            Rotate
          </span>
          <input
            type='number'
            className='h-7 min-w-0 flex-1 rounded-md px-2 text-right text-label text-foreground outline-none focus:ring-1 focus:ring-foreground'
            style={{ background: 'var(--panel-input-bg)' }}
            value={rotationFromGradientTransform(paint.transform)}
            onChange={(e) => handleRotateChange(Number(e.target.value))}
            min={0}
            max={HUE_CYCLE_DEGREES}
          />
        </label>
      )}

      <SaturationBrightnessArea
        hsva={stopHsva}
        onChange={handleStopHsvaChange}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />
      <HueSlider
        hsva={stopHsva}
        onChange={handleStopHsvaChange}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />
      <AlphaSlider
        hsva={stopHsva}
        onChange={handleStopHsvaChange}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />
      <ColorInputs hsva={stopHsva} onChange={handleStopHsvaChange} />
      {documentColors.length > 0 && (
        <div className='border-t border-[var(--panel-separator)] pt-2'>
          <DocumentColorSwatches
            colors={documentColors}
            onSelect={handleStopColorChange}
          />
        </div>
      )}
    </div>
  );
}
