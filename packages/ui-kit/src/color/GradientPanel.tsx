import { useState, useCallback } from 'react';
import {
  rgbaToHsva,
  hsvaToRgba,
  type GradientPaint,
  type GradientTransform,
  type ColorStop,
  type HSVA,
} from '@repo/paint';
import { GradientStopBar } from './GradientStopBar';
import { SaturationBrightnessArea } from './SaturationBrightnessArea';
import { HueSlider } from './HueSlider';
import { AlphaSlider } from './AlphaSlider';
import { ColorInputs } from './ColorInputs';

type GradientType = GradientPaint['type'];

const GRADIENT_TYPES: { value: GradientType; label: string }[] = [
  { value: 'linear-gradient', label: 'Linear' },
  { value: 'radial-gradient', label: 'Radial' },
  { value: 'angular-gradient', label: 'Angular' },
  { value: 'diamond-gradient', label: 'Diamond' },
];

/**
 * A rotation (degrees, about the normalized box centre) → the 2×3 gradient
 * `transform` — the minimum-viable authoring of P4's affine on EVERY gradient
 * kind (radial / angular / diamond have no `angle` field, so this is their only
 * rotate control; for linear it composes on top of the axis). `T = translate(c)
 * · R(deg) · translate(-c)` with `c = (0.5, 0.5)`. `0°` maps back to `undefined`
 * (axis-aligned), keeping a non-rotated gradient's model clean. Full on-canvas
 * handles that also express shear/scale are the richer follow-up.
 */
export function rotationToGradientTransform(deg: number): GradientTransform | undefined {
  const norm = ((deg % 360) + 360) % 360;
  if (norm === 0) return undefined;
  const rad = (norm * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [cos, -sin, 0.5 - 0.5 * (cos - sin), sin, cos, 0.5 - 0.5 * (sin + cos)];
}

/** Read the rotation (degrees, 0–359) back from a transform's linear part. */
export function rotationFromGradientTransform(transform: GradientTransform | undefined): number {
  if (!transform) return 0;
  const deg = (Math.atan2(transform[3], transform[0]) * 180) / Math.PI;
  return Math.round(((deg % 360) + 360) % 360);
}

interface GradientPanelProps {
  paint: GradientPaint;
  onChange: (paint: GradientPaint) => void;
}

export function GradientPanel({ paint, onChange }: GradientPanelProps) {
  const [selectedStop, setSelectedStop] = useState(0);
  const currentStop = paint.stops[selectedStop] ?? paint.stops[0]!;
  const stopHsva = rgbaToHsva(currentStop.color);

  const handleTypeChange = useCallback(
    (type: GradientType) => {
      const base = { stops: paint.stops };
      let newPaint: GradientPaint;
      switch (type) {
        case 'linear-gradient': newPaint = { type, ...base, angle: 0 }; break;
        case 'radial-gradient': newPaint = { type, ...base, center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } }; break;
        case 'angular-gradient': newPaint = { type, ...base, center: { x: 0.5, y: 0.5 }, angle: 0 }; break;
        case 'diamond-gradient': newPaint = { type, ...base, center: { x: 0.5, y: 0.5 }, radius: { x: 0.5, y: 0.5 } }; break;
      }
      onChange(newPaint);
    },
    [paint.stops, onChange],
  );

  const handleStopsChange = useCallback(
    (stops: ColorStop[]) => { onChange({ ...paint, stops } as GradientPaint); },
    [paint, onChange],
  );

  const handleStopColorChange = useCallback(
    (hsva: HSVA) => {
      const newColor = hsvaToRgba(hsva);
      const newStops = paint.stops.map((s, i) => i === selectedStop ? { ...s, color: newColor } : s);
      onChange({ ...paint, stops: newStops } as GradientPaint);
    },
    [paint, selectedStop, onChange],
  );

  const handleAngleChange = useCallback(
    (angle: number) => {
      if ('angle' in paint) onChange({ ...paint, angle } as GradientPaint);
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
    <div className="flex flex-col gap-2">
      <div className="flex gap-1">
        {GRADIENT_TYPES.map(({ value, label }) => (
          <button
            key={value} type="button"
            onClick={() => handleTypeChange(value)}
            className={`text-[10px] px-2 py-0.5 rounded ${paint.type === value ? 'bg-surface-tertiary text-foreground' : 'text-foreground-muted hover:text-foreground'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <GradientStopBar stops={paint.stops} selectedIndex={selectedStop} onChange={handleStopsChange} onSelectStop={setSelectedStop} />

      {'angle' in paint && (
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-foreground-muted">Angle</span>
          <input
            type="number"
            className="bg-surface-secondary text-foreground text-xs font-mono px-1.5 py-0.5 rounded w-16"
            value={Math.round(paint.angle)} onChange={(e) => handleAngleChange(Number(e.target.value))} min={0} max={360}
          />
        </div>
      )}

      {/* Rotation → the 2×3 `transform` (P4). Available on every gradient kind —
          for radial/angular/diamond it's the only rotate control. Wrapped in a
          <label> so the input has an accessible name (no test-only props). */}
      <label className="flex items-center gap-2">
        <span className="text-[10px] text-foreground-muted">Rotate</span>
        <input
          type="number"
          className="bg-surface-secondary text-foreground text-xs font-mono px-1.5 py-0.5 rounded w-16"
          value={rotationFromGradientTransform(paint.transform)}
          onChange={(e) => handleRotateChange(Number(e.target.value))}
          min={0}
          max={360}
        />
      </label>

      <SaturationBrightnessArea hsva={stopHsva} onChange={handleStopColorChange} />
      <HueSlider hsva={stopHsva} onChange={handleStopColorChange} />
      <AlphaSlider hsva={stopHsva} onChange={handleStopColorChange} />
      <ColorInputs hsva={stopHsva} onChange={handleStopColorChange} />
    </div>
  );
}
