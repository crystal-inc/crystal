import { useState, useCallback } from 'react';
import {
  rgbaToHex,
  hexToRgba,
  rgbaToHsva,
  hsvaToRgba,
  rgbaToHsla,
  hslaToRgba,
  type HSVA,
  type RGBA,
} from '@repo/paint';
import { useDraftEditor, type ParseResult } from '../hooks';
import {
  COLOR_PERCENT_SCALE,
  HUE_CYCLE_DEGREES,
  RGB_CHANNEL_MAX,
} from './metrics';
import { FIELD_SURFACE_CLASS } from '../inputs/fieldSurface';

type InputMode = 'hex' | 'rgb' | 'hsl';

interface ColorInputsProps {
  hsva: HSVA;
  onChange: (hsva: HSVA) => void;
}

export function ColorInputs({ hsva, onChange }: ColorInputsProps) {
  const [mode, setMode] = useState<InputMode>('hex');
  const rgba = hsvaToRgba(hsva);

  const cycleMode = useCallback(() => {
    setMode((m) => (m === 'hex' ? 'rgb' : m === 'rgb' ? 'hsl' : 'hex'));
  }, []);

  const handleHexChange = useCallback(
    (value: string) => {
      onChange(rgbaToHsva(hexToRgba(value, hsva.a)));
    },
    [hsva.a, onChange],
  );

  const handleRgbChange = useCallback(
    (channel: 'r' | 'g' | 'b', value: number) => {
      const newRgba: RGBA = { ...rgba, [channel]: value / RGB_CHANNEL_MAX };
      onChange(rgbaToHsva(newRgba));
    },
    [rgba, onChange],
  );

  const handleHslChange = useCallback(
    (channel: 'h' | 's' | 'l', value: number) => {
      const hsla = rgbaToHsla(rgba);
      const updated = {
        ...hsla,
        [channel]: channel === 'h' ? value : value / COLOR_PERCENT_SCALE,
      };
      onChange(rgbaToHsva(hslaToRgba(updated)));
    },
    [rgba, onChange],
  );

  return (
    <div className='flex items-center gap-1.5'>
      <button
        type='button'
        onClick={cycleMode}
        aria-label={`Color format: ${mode.toUpperCase()}`}
        className='h-7 w-10 shrink-0 cursor-pointer rounded-md text-caption font-medium uppercase text-foreground-muted transition-colors hover:bg-foreground/6 hover:text-foreground'
      >
        {mode}
      </button>
      {mode === 'hex' && (
        <HexField
          value={rgbaToHex(rgba).toUpperCase()}
          onChange={handleHexChange}
        />
      )}
      {mode === 'rgb' && (
        <div className='flex flex-1 gap-1'>
          <NumberField
            label='Red'
            value={Math.round(rgba.r * RGB_CHANNEL_MAX)}
            onChange={(v) => handleRgbChange('r', v)}
            min={0}
            max={RGB_CHANNEL_MAX}
          />
          <NumberField
            label='Green'
            value={Math.round(rgba.g * RGB_CHANNEL_MAX)}
            onChange={(v) => handleRgbChange('g', v)}
            min={0}
            max={RGB_CHANNEL_MAX}
          />
          <NumberField
            label='Blue'
            value={Math.round(rgba.b * RGB_CHANNEL_MAX)}
            onChange={(v) => handleRgbChange('b', v)}
            min={0}
            max={RGB_CHANNEL_MAX}
          />
        </div>
      )}
      {mode === 'hsl' &&
        (() => {
          const hsla = rgbaToHsla(rgba);
          return (
            <div className='flex flex-1 gap-1'>
              <NumberField
                label='Hue'
                value={Math.round(hsva.h)}
                onChange={(v) => handleHslChange('h', v)}
                min={0}
                max={HUE_CYCLE_DEGREES}
              />
              <NumberField
                label='Saturation'
                value={Math.round(hsla.s * COLOR_PERCENT_SCALE)}
                onChange={(v) => handleHslChange('s', v)}
                min={0}
                max={COLOR_PERCENT_SCALE}
              />
              <NumberField
                label='Lightness'
                value={Math.round(hsla.l * COLOR_PERCENT_SCALE)}
                onChange={(v) => handleHslChange('l', v)}
                min={0}
                max={COLOR_PERCENT_SCALE}
              />
            </div>
          );
        })()}
    </div>
  );
}

const HEX_RE = /^#?[0-9a-fA-F]{3}$|^#?[0-9a-fA-F]{6}$/;

function parseHex(input: string): ParseResult<string> {
  if (!HEX_RE.test(input)) return { ok: false, error: `Invalid hex: ${input}` };
  return { ok: true, value: input.startsWith('#') ? input : `#${input}` };
}

function HexField({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const { bindings } = useDraftEditor<string, string>({
    external: value,
    parse: parseHex,
    onCommit: onChange,
  });
  return (
    <input
      aria-label='Hex color'
      className={`h-7 w-full rounded-md px-2 text-label tracking-wide text-foreground outline-none transition-shadow focus:ring-1 focus:ring-foreground ${FIELD_SURFACE_CLASS}`}
      {...bindings}
    />
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
}) {
  const { bindings } = useDraftEditor<number, number>({
    external: value,
    format: (n) => String(n),
    parse: (input): ParseResult<number> => {
      const n = parseInt(input, 10);
      if (!Number.isFinite(n))
        return { ok: false, error: `Not a number: ${input}` };
      return { ok: true, value: Math.max(min, Math.min(max, n)) };
    },
    onCommit: onChange,
  });
  return (
    <input
      aria-label={label}
      className={`h-7 w-full rounded-md px-1.5 text-center text-label text-foreground outline-none transition-shadow focus:ring-1 focus:ring-foreground ${FIELD_SURFACE_CLASS}`}
      {...bindings}
    />
  );
}
