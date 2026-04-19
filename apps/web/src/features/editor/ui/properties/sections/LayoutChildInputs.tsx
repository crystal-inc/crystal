import { useLayoutChild } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import type { SizingMode } from '@repo/engine/layout';

// 'hug' is defined in SizingMode but not yet implemented in computeLayout
// (treated as 'fixed'). Omitted from UI until implemented.
const SIZING_OPTIONS: { value: SizingMode; label: string }[] = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'fill', label: 'Fill' },
];

export function LayoutChildInputs({ nodeId }: { nodeId: string }) {
  const {
    isInsideAutoLayout, parentLayout, layoutChild,
    setSizingAlongPrimary, setSizingAlongCross, setIsAbsolute,
  } = useLayoutChild(nodeId);

  if (!isInsideAutoLayout) return null;

  const primaryLabel = parentLayout?.mode === 'horizontal' ? 'W sizing' : 'H sizing';
  const crossLabel = parentLayout?.mode === 'horizontal' ? 'H sizing' : 'W sizing';
  const currentPrimary = layoutChild?.sizingAlongPrimary ?? 'fixed';
  const currentCross = layoutChild?.sizingAlongCross ?? 'fixed';
  const isAbsolute = layoutChild?.isAbsolute ?? false;

  return (
    <Properties.Section label="Layout child">
      <Properties.Row label={primaryLabel}>
        <select
          value={currentPrimary}
          onChange={(e) => setSizingAlongPrimary(e.target.value as SizingMode)}
          className="w-full bg-panel-input-bg border border-panel-separator rounded px-2 py-1 text-xs text-foreground"
        >
          {SIZING_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </Properties.Row>

      <Properties.Row label={crossLabel}>
        <select
          value={currentCross}
          onChange={(e) => setSizingAlongCross(e.target.value as SizingMode)}
          className="w-full bg-panel-input-bg border border-panel-separator rounded px-2 py-1 text-xs text-foreground"
        >
          {SIZING_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </Properties.Row>

      <label className="flex items-center gap-2 text-xs text-foreground-muted cursor-pointer">
        <input
          type="checkbox"
          checked={isAbsolute}
          onChange={(e) => setIsAbsolute(e.target.checked)}
          className="rounded"
        />
        Absolute position
      </label>
    </Properties.Section>
  );
}
