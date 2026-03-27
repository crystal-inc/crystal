import { useState, useCallback, useEffect } from 'react';
import { rgbaToHex, hexToRgba, rgbaToHsva, hsvaToRgba, rgbaToHsla, hslaToRgba } from '@repo/engine';
import type { HSVA, RGBA } from '@repo/engine';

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
        className="text-[10px] text-foreground-muted hover:text-foreground font-mono uppercase w-7 shrink-0"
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

function HexField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [local, setLocal] = useState(value);
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setLocal(value); }, [value, focused]);
  const commit = () => {
    const hex = local.startsWith('#') ? local : `#${local}`;
    if (/^#[0-9a-fA-F]{6}$/.test(hex) || /^#[0-9a-fA-F]{3}$/.test(hex)) {
      onChange(hex);
    } else {
      setLocal(value);
    }
  };
  return (
    <input
      className="bg-surface-secondary text-foreground text-xs font-mono px-1.5 py-0.5 rounded w-full"
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => { setFocused(false); commit(); }}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

function NumberField({ value, onChange, min, max }: { value: number; onChange: (v: number) => void; min: number; max: number }) {
  const [local, setLocal] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setLocal(String(value)); }, [value, focused]);
  const commit = () => {
    const n = parseInt(local, 10);
    if (!isNaN(n)) onChange(Math.max(min, Math.min(max, n)));
    else setLocal(String(value));
  };
  return (
    <input
      className="bg-surface-secondary text-foreground text-xs font-mono px-1.5 py-0.5 rounded w-full text-center"
      value={local}
      onChange={(e) => setLocal(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => { setFocused(false); commit(); }}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}
