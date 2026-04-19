import type { TypedValue, VariableType, GradientValue } from '@repo/engine/variables';
import { getDefaultValue } from '@repo/engine/variables';
import { rgbaToHex, hexToRgba, rgbaToCss, isRGBA, BLACK, WHITE } from '@repo/paint';
import { ReferenceInput } from '@/features/variables/shared/components/ReferenceInput';
import { Plus, Trash2 } from 'lucide-react';

interface Props {
  value: TypedValue<VariableType>;
  onChange: (value: TypedValue<VariableType>) => void;
}

const inputClass =
  'h-7 px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono flex-1 min-w-0';

const GRADIENT_TYPES = ['linear', 'radial', 'angular', 'diamond'] as const;

const DEFAULT_GRADIENT: GradientValue = {
  type: 'linear',
  stops: [
    { color: { kind: 'raw', value: { ...BLACK } }, position: 0 },
    { color: { kind: 'raw', value: { ...WHITE } }, position: 1 },
  ],
  angle: 0,
};

function ColorStopField({
  typedValue,
  onChange,
}: {
  typedValue: TypedValue<'color'>;
  onChange: (tv: TypedValue<'color'>) => void;
}) {
  const isRef = typedValue.kind === 'reference';
  const rgba = typedValue.kind === 'raw' && isRGBA(typedValue.value) ? typedValue.value : BLACK;
  const hex = rgbaToHex(rgba);

  return (
    <ReferenceInput
      referencePath={isRef ? typedValue.path : null}
      expectedType="color"
      onSetReference={(path) => onChange({ kind: 'reference', path, expectedType: 'color' })}
      onClearReference={() => onChange(getDefaultValue('color') as TypedValue<'color'>)}
    >
      <div className="flex items-center gap-1.5 flex-1 min-w-0">
        <span
          className="w-5 h-5 rounded border border-[var(--panel-separator)] shrink-0"
          style={{ backgroundColor: rgbaToCss(rgba) }}
        />
        <input
          className={inputClass}
          value={hex}
          onChange={(e) => {
            const parsed = hexToRgba(e.target.value);
            if (parsed) onChange({ kind: 'raw', value: parsed });
          }}
        />
      </div>
    </ReferenceInput>
  );
}

export function GradientValueInput({ value, onChange }: Props) {
  const gradient: GradientValue =
    value.kind === 'raw' && typeof value.value === 'object' && value.value !== null
      ? (value.value as GradientValue)
      : DEFAULT_GRADIENT;

  function update(partial: Partial<GradientValue>) {
    const next = { ...gradient, ...partial };
    onChange({ kind: 'raw', value: next });
  }

  function updateStop(index: number, stop: GradientValue['stops'][number]) {
    const next = [...gradient.stops];
    next[index] = stop;
    update({ stops: next });
  }

  function removeStop(index: number) {
    if (gradient.stops.length <= 2) return;
    update({ stops: gradient.stops.filter((_, i) => i !== index) });
  }

  function addStop() {
    const lastPos = gradient.stops[gradient.stops.length - 1]?.position ?? 0;
    const newPos = Math.min(lastPos + 0.25, 1);
    update({
      stops: [
        ...gradient.stops,
        { color: { kind: 'raw', value: { ...BLACK } }, position: newPos },
      ],
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      {/* Type selector */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-[var(--foreground-muted)] w-16 shrink-0">Type</span>
        <select
          className={inputClass}
          value={gradient.type}
          onChange={(e) => update({ type: e.target.value as GradientValue['type'] })}
        >
          {GRADIENT_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      {/* Angle (for linear) */}
      {gradient.type === 'linear' && (
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-[var(--foreground-muted)] w-16 shrink-0">Angle</span>
          <input
            className={inputClass}
            type="number"
            value={gradient.angle ?? 0}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (!Number.isNaN(num)) update({ angle: num });
            }}
          />
        </div>
      )}

      {/* Color stops */}
      <div className="flex flex-col gap-1">
        <span className="text-[10px] text-[var(--foreground-muted)]">Stops</span>
        {gradient.stops.map((stop, i) => (
          <div key={i} className="flex items-center gap-1.5 pl-2">
            <ColorStopField
              typedValue={stop.color}
              onChange={(tv) => updateStop(i, { ...stop, color: tv })}
            />
            <input
              className="h-7 w-14 px-1 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none font-mono text-center shrink-0"
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={stop.position}
              onChange={(e) => {
                const num = Number(e.target.value);
                if (!Number.isNaN(num)) updateStop(i, { ...stop, position: Math.max(0, Math.min(1, num)) });
              }}
            />
            {gradient.stops.length > 2 && (
              <button
                type="button"
                className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] shrink-0"
                onClick={() => removeStop(i)}
              >
                <Trash2 size={10} />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="flex items-center gap-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] self-start pl-2"
          onClick={addStop}
        >
          <Plus size={10} />
          Add Stop
        </button>
      </div>
    </div>
  );
}
