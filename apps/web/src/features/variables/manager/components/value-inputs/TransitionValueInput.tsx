import type { TypedValue, TransitionValue } from '@repo/engine/variables';
import { TextValueInput } from './TextValueInput';
import { CubicBezierInput } from './CubicBezierInput';

interface Props {
  value: TypedValue<'transition'>;
  onChange: (value: TypedValue<'transition'>) => void;
  excludePath?: string;
}

const DEFAULT: TransitionValue = {
  duration: { kind: 'raw', value: 150, expectedType: 'duration' },
  timingFunction: { kind: 'raw', value: [0.4, 0, 0.2, 1], expectedType: 'cubicBezier' },
  delay: { kind: 'raw', value: 0, expectedType: 'duration' },
};

/**
 * Editor for `transition` composite tokens: `{ duration, timingFunction, delay }`.
 * Each sub-field is its own TypedValue, so any of them can be a raw value,
 * reference to another variable, or expression — the existing scalar inputs
 * handle that.
 */
export function TransitionValueInput({ value, onChange, excludePath }: Props) {
  const composite: TransitionValue =
    value.kind === 'raw' && typeof value.value === 'object' && value.value !== null
      ? (value.value as TransitionValue)
      : DEFAULT;

  function patch(partial: Partial<TransitionValue>) {
    onChange({ kind: 'raw', value: { ...composite, ...partial } });
  }

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 text-[var(--foreground-muted)]">Duration</span>
        <div className="flex-1">
          <TextValueInput
            value={composite.duration}
            onChange={(v) => patch({ duration: v as TypedValue<'duration'> })}
            variableType="duration"
            excludePath={excludePath}
            numeric
          />
        </div>
        <span className="text-[10px] text-[var(--foreground-muted)]">ms</span>
      </label>

      <label className="flex items-start gap-2 text-[11px]">
        <span className="w-16 text-[var(--foreground-muted)] pt-1">Easing</span>
        <div className="flex-1">
          <CubicBezierInput
            value={composite.timingFunction}
            onChange={(v) => patch({ timingFunction: v as TypedValue<'cubicBezier'> })}
          />
        </div>
      </label>

      <label className="flex items-center gap-2 text-[11px]">
        <span className="w-16 text-[var(--foreground-muted)]">Delay</span>
        <div className="flex-1">
          <TextValueInput
            value={composite.delay}
            onChange={(v) => patch({ delay: v as TypedValue<'duration'> })}
            variableType="duration"
            excludePath={excludePath}
            numeric
          />
        </div>
        <span className="text-[10px] text-[var(--foreground-muted)]">ms</span>
      </label>
    </div>
  );
}
