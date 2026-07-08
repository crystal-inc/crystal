import { useState } from 'react';
import { ChevronDown, Anchor, Ruler } from 'lucide-react';
import { useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import type { SizingMode } from '@repo/engine/layout';

// 'hug' is defined in SizingMode but not yet implemented in computeLayout
// (treated as 'fixed'). Omitted from UI until implemented.
const SIZING_OPTIONS: { value: SizingMode; label: string }[] = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'fill', label: 'Fill' },
];

export function LayoutChildInputs({ ids }: { ids: readonly string[] }) {
  const {
    isInsideAutoLayout, parentLayout, layoutChild,
    setSizingAlongPrimary, setSizingAlongCross, setPrimaryGrow, setIsAbsolute,
    setMinWidth, setMaxWidth, setMinHeight, setMaxHeight,
  } = useLayoutChild(ids);

  // Min/max clamps are an advanced control — collapsed unless the child already
  // has one set (then it stays open so the value is visible).
  const hasAnyLimit =
    layoutChild?.minWidth !== undefined || layoutChild?.maxWidth !== undefined ||
    layoutChild?.minHeight !== undefined || layoutChild?.maxHeight !== undefined;
  const [showLimits, setShowLimits] = useState(hasAnyLimit);

  if (!isInsideAutoLayout) return null;

  const primaryLabel = parentLayout?.mode === 'horizontal' ? 'W' : 'H';
  const crossLabel = parentLayout?.mode === 'horizontal' ? 'H' : 'W';
  const currentPrimary = layoutChild?.sizingAlongPrimary ?? 'fixed';
  const currentCross = layoutChild?.sizingAlongCross ?? 'fixed';
  const isAbsolute = layoutChild?.isAbsolute ?? false;
  // Flex-grow weight is only meaningful for a fill child on the primary axis.
  const isFillPrimary = currentPrimary === 'fill';
  const grow = layoutChild?.primaryGrow ?? 1;
  const limitsOpen = showLimits || hasAnyLimit;

  return (
    <Properties.Section
      label='Layout child'
      action={
        <div className='flex items-center gap-0.5'>
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation();
              setShowLimits((v) => !v);
            }}
            aria-label='Toggle size limits'
            aria-pressed={limitsOpen}
            title='Min / max size'
            className={`flex items-center justify-center w-5 h-5 rounded-md cursor-pointer transition-colors ${
              limitsOpen
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
            }`}
          >
            <Ruler size={12} />
          </button>
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation();
              setIsAbsolute(!isAbsolute);
            }}
            aria-label='Toggle absolute position'
            title='Absolute position'
            className={`flex items-center justify-center w-5 h-5 rounded-md cursor-pointer transition-colors ${
              isAbsolute
                ? 'bg-primary text-primary-foreground'
                : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
            }`}
          >
            <Anchor size={12} />
          </button>
        </div>
      }
    >
      <Properties.Grid>
        <LabeledSelect
          label={primaryLabel}
          value={currentPrimary}
          onChange={setSizingAlongPrimary}
          options={SIZING_OPTIONS}
        />
        <LabeledSelect
          label={crossLabel}
          value={currentCross}
          onChange={setSizingAlongCross}
          options={SIZING_OPTIONS}
        />
      </Properties.Grid>
      {isFillPrimary && (
        <Properties.Grid>
          <PropertyInput
            label='Grow'
            ariaLabel='Grow'
            value={grow}
            onChange={setPrimaryGrow}
            min={0}
            step={1}
            precision={2}
          />
        </Properties.Grid>
      )}
      {limitsOpen && (
        <Properties.Grid>
          <SizeLimitInput label='Min W' ariaLabel='Min width'  value={layoutChild?.minWidth}  onCommit={setMinWidth} />
          <SizeLimitInput label='Max W' ariaLabel='Max width'  value={layoutChild?.maxWidth}  onCommit={setMaxWidth} />
          <SizeLimitInput label='Min H' ariaLabel='Min height' value={layoutChild?.minHeight} onCommit={setMinHeight} />
          <SizeLimitInput label='Max H' ariaLabel='Max height' value={layoutChild?.maxHeight} onCommit={setMaxHeight} />
        </Properties.Grid>
      )}
    </Properties.Section>
  );
}

/** Optional non-negative numeric input for a min/max clamp. Empty ⇒ clears the
 *  clamp (commits `undefined`); a number sets it. Uses `useDraftEditor` so an
 *  empty field is a first-class "no clamp" state, not `0`. */
function SizeLimitInput({
  label,
  ariaLabel,
  value,
  onCommit,
}: {
  label: string;
  ariaLabel: string;
  value: number | undefined;
  onCommit: (v: number | undefined) => void;
}) {
  const { bindings } = useDraftEditor<number | undefined, number | undefined>({
    external: value,
    format: (v) => (v === undefined ? '' : String(v)),
    parse: (input) => {
      const t = input.trim();
      if (t === '') return { ok: true, value: undefined };
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0) return { ok: false, error: 'Enter a positive number' };
      return { ok: true, value: n };
    },
    onCommit,
  });

  return (
    <div
      className='relative flex items-center h-7 rounded-md px-2 gap-1 text-[11px]'
      style={{ background: 'var(--panel-input-bg)' }}
    >
      <span className='text-foreground-muted shrink-0'>{label}</span>
      <input
        {...bindings}
        aria-label={ariaLabel}
        placeholder='–'
        inputMode='numeric'
        className='flex-1 min-w-0 bg-transparent text-foreground outline-none'
      />
    </div>
  );
}

interface LabeledSelectProps<T extends string> {
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: readonly { value: T; label: string }[];
}

/** Input.Root-shaped wrapper around a native `<select>` — same height, bg,
 *  border, and label-prefix pattern as numeric Property inputs. */
function LabeledSelect<T extends string>({ label, value, onChange, options }: LabeledSelectProps<T>) {
  return (
    <div
      className='relative flex items-center h-7 rounded-md px-2 gap-1 text-[11px]'
      style={{ background: 'var(--panel-input-bg)' }}
    >
      <span className='text-foreground-muted shrink-0'>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className='flex-1 bg-transparent appearance-none cursor-pointer text-foreground outline-none pr-4'
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <ChevronDown
        size={10}
        className='pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted'
      />
    </div>
  );
}
