import { Tooltip } from '@repo/ui-kit/overlays';
interface StyleOverrideDotProps {
  readonly fieldLabel: string;
  readonly stylePath: string;
  readonly onReset: () => void;
}

/**
 * Marks a field that no longer follows its composite style (spec §5.3). It sits
 * on the field's corner — the field's wrapper must be `relative` — so it takes
 * no width. A style is re-applied as a whole, so resetting clears every override.
 */
export function StyleOverrideDot({
  fieldLabel,
  stylePath,
  onReset,
}: StyleOverrideDotProps) {
  return (
    <Tooltip
      description={`${fieldLabel} overrides ${stylePath}. Resetting re-applies the whole style.`}
    >
      <button
        type='button'
        aria-label={`Reset ${fieldLabel} to style`}
        onClick={onReset}
        className='absolute -right-0.5 -top-0.5 z-10 h-1.5 w-1.5 rounded-full bg-foreground outline-none ring-2 ring-[var(--panel-bg)] focus-visible:ring-foreground/30'
      />
    </Tooltip>
  );
}
