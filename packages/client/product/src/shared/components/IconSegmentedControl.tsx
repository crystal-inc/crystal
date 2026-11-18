import type { IconComponent } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';

export interface IconSegment<T extends string> {
  value: T;
  label: string;
  Icon: IconComponent;
}

export function IconSegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly IconSegment<T>[];
  onChange(value: T): void;
  className?: string;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className={cn(
        'inline-flex h-8 shrink-0 items-center rounded-[8px] bg-[var(--app-control-well-bg)] p-0.5',
        className,
      )}
    >
      {options.map(({ value: option, label, Icon }) => {
        const active = option === value;
        return (
          <Tooltip key={option} label={label}>
            <button
              type='button'
              aria-label={label}
              aria-pressed={active}
              onClick={() => onChange(option)}
              className={cn(
                'flex size-7 cursor-pointer items-center justify-center rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 motion-reduce:transition-none',
                active
                  ? 'bg-[var(--app-control-raised-bg)] text-[var(--dashboard-text,var(--foreground))] shadow-[var(--app-control-raised-shadow)]'
                  : 'bg-transparent text-[var(--dashboard-text-tertiary,var(--app-label-muted))] hover:text-[var(--dashboard-text,var(--foreground))]',
              )}
            >
              <Icon aria-hidden size={16} strokeWidth={1.5} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
