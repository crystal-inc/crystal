import { AlertCircle } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';

export function ConnectionStatusIcon({
  label,
  detail,
  icon: Icon = AlertCircle,
  className,
}: {
  label: string;
  detail: string;
  icon?: typeof AlertCircle;
  className?: string;
}) {
  return (
    <Tooltip description={detail} triggerOn='click'>
      <button
        type='button'
        aria-label={label}
        className={cn(
          'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
          className,
        )}
      >
        <Icon size={16} aria-hidden='true' />
      </button>
    </Tooltip>
  );
}
