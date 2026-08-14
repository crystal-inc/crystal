import {
  hsvaToRgba,
  rgbaToHsva,
  type HSVA,
  type SolidPaint,
} from '@repo/paint';
import { useCallback } from 'react';
import { AlphaSlider } from './AlphaSlider';
import { ColorInputs } from './ColorInputs';
import { HueSlider } from './HueSlider';
import { SaturationBrightnessArea } from './SaturationBrightnessArea';
import { effectiveSolidOpacity, normalizeSolidOpacity } from './solidOpacity';
import type { SolidOpacityMode } from './types';

interface SolidColorEditorProps {
  paint: SolidPaint;
  opacity: number;
  opacityMode: SolidOpacityMode;
  onChange: (paint: SolidPaint, opacity: number) => void;
  onInteractionStart?: () => void;
  onInteractionEnd?: () => void;
  onInteractionCancel?: () => void;
}

export function SolidColorEditor({
  paint,
  opacity,
  opacityMode,
  onChange,
  onInteractionStart,
  onInteractionEnd,
  onInteractionCancel,
}: SolidColorEditorProps) {
  const hsva = rgbaToHsva(paint.color);

  const handleColorChange = useCallback(
    (next: HSVA) => {
      onChange({ ...paint, color: hsvaToRgba(next) }, opacity);
    },
    [onChange, opacity, paint],
  );

  const handleOpacityChange = useCallback(
    (value: number) => {
      if (opacityMode === 'paint-opacity') {
        const normalized = normalizeSolidOpacity(paint.color, value);
        onChange({ ...paint, color: normalized.color }, normalized.opacity);
        return;
      }

      onChange({ ...paint, color: { ...paint.color, a: value } }, opacity);
    },
    [onChange, opacity, opacityMode, paint],
  );

  const alphaValue =
    opacityMode === 'paint-opacity'
      ? effectiveSolidOpacity(paint.color, opacity)
      : paint.color.a;

  return (
    <div className='flex flex-col gap-2'>
      <SaturationBrightnessArea
        hsva={hsva}
        onChange={handleColorChange}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />
      <HueSlider
        hsva={hsva}
        onChange={handleColorChange}
        onInteractionStart={onInteractionStart}
        onInteractionEnd={onInteractionEnd}
        onInteractionCancel={onInteractionCancel}
      />
      {opacityMode !== 'none' && (
        <AlphaSlider
          value={alphaValue}
          color={paint.color}
          onChange={handleOpacityChange}
          onInteractionStart={onInteractionStart}
          onInteractionEnd={onInteractionEnd}
          onInteractionCancel={onInteractionCancel}
        />
      )}
      <ColorInputs hsva={hsva} onChange={handleColorChange} />
    </div>
  );
}
