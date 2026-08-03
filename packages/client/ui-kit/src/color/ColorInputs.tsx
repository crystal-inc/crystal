import { useState, useCallback } from 'react';
import { rgbaToHex, hexToRgba, rgbaToHsva, hsvaToRgba, rgbaToHsla, hslaToRgba, type HSVA, type RGBA } from '@repo/paint';
import { useDraftEditor, type ParseResult } from '../hooks';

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
      const newRgba: RGBA = { ...rgba, [channel]: value / 255 };
      onChange(rgbaToHsva(newRgba));
    },
    [rgba, onChange],
  );

  const handleHslChange = useCallback(
    (channel: 'h' | 's' | 'l', value: number) => {
      const hsla = rgbaToHsla(rgba);
      const updated = { ...hsla, [channel]: channel === 'h' ? value : value / 100 };
      onChange(rgbaToHsva(hslaToRgba(updated)));
    },
    [rgba, onChange],
  );

  return (
    <div className="flex items-center gap-1">
      <button
        type="button" onClick={cycleMode}
        className="text-caption text-foreground-muted hover:text-foreground font-mono uppercase w-7 shrink-0"
      >
        {mode}
      </button>
      {mode === 'hex' && <HexField value={rgbaToHex(rgba)} onChange={handleHexChange} />}
      {mode === 'rgb' && (
        <div className="flex gap-1 flex-1">
          <NumberField value={Math.round(rgba.r * 255)} onChange={(v) => handleRgbChange('r', v)} min={0} max={255} />
          <NumberField value={Math.round(rgba.g * 255)} onChange={(v) => handleRgbChange('g', v)} min={0} max={255} />
          <NumberField value={Math.round(rgba.b * 255)} onChange={(v) => handleRgbChange('b', v)} min={0} max={255} />
        </div>
      )}
      {mode === 'hsl' && (() => {
        const hsla = rgbaToHsla(rgba);
        return (
          <div className="flex gap-1 flex-1">
            <NumberField value={Math.round(hsva.h)} onChange={(v) => handleHslChange('h', v)} min={0} max={360} />
            <NumberField value={Math.round(hsla.s * 100)} onChange={(v) => handleHslChange('s', v)} min={0} max={100} />
            <NumberField value={Math.round(hsla.l * 100)} onChange={(v) => handleHslChange('l', v)} min={0} max={100} />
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

function HexField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { bindings } = useDraftEditor<string, string>({
    external: value,
    parse: parseHex,
    onCommit: onChange,
  });
  return (
    <input
      className="bg-surface-secondary text-foreground text-section-label font-mono px-1.5 py-0.5 rounded w-full"
      aria-label="Hex color"
      {...bindings}
    />
  );
}

function NumberField({ value, onChange, min, max }: { value: number; onChange: (v: number) => void; min: number; max: number }) {
  const { bindings } = useDraftEditor<number, number>({
    external: value,
    format: (n) => String(n),
    parse: (input): ParseResult<number> => {
      const n = parseInt(input, 10);
      if (!Number.isFinite(n)) return { ok: false, error: `Not a number: ${input}` };
      return { ok: true, value: Math.max(min, Math.min(max, n)) };
    },
    onCommit: onChange,
  });
  return (
    <input
      className="bg-surface-secondary text-foreground text-section-label font-mono px-1.5 py-0.5 rounded w-full text-center"
      {...bindings}
    />
  );
}
