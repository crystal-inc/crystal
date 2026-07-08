import { ChevronDown, Anchor } from 'lucide-react';
import { useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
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
  } = useLayoutChild(ids);

  if (!isInsideAutoLayout) return null;

  const primaryLabel = parentLayout?.mode === 'horizontal' ? 'W' : 'H';
  const crossLabel = parentLayout?.mode === 'horizontal' ? 'H' : 'W';
  const currentPrimary = layoutChild?.sizingAlongPrimary ?? 'fixed';
  const currentCross = layoutChild?.sizingAlongCross ?? 'fixed';
  const isAbsolute = layoutChild?.isAbsolute ?? false;
  // Flex-grow weight is only meaningful for a fill child on the primary axis.
  const isFillPrimary = currentPrimary === 'fill';
  const grow = layoutChild?.primaryGrow ?? 1;

  return (
    <Properties.Section
      label='Layout child'
      action={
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
    </Properties.Section>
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
