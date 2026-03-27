import { useState, useCallback } from 'react';
import { rgbaToHsva, hsvaToRgba } from '@repo/engine';
import type { GradientPaint, ColorStop, HSVA } from '@repo/engine';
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

      <SaturationBrightnessArea hsva={stopHsva} onChange={handleStopColorChange} />
      <HueSlider hsva={stopHsva} onChange={handleStopColorChange} />
      <AlphaSlider hsva={stopHsva} onChange={handleStopColorChange} />
      <ColorInputs hsva={stopHsva} onChange={handleStopColorChange} />
    </div>
  );
}
