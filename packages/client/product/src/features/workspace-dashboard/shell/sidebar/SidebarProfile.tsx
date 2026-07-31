import { ChevronDown } from '@repo/ui-kit/icons';

export function SidebarProfile() {
  return (
    <div className='flex items-center gap-2 px-3 pb-3 pt-2'>
      <span
        aria-hidden='true'
        className='flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-label font-semibold text-primary-foreground'
      >
        D
      </span>
      <span className='flex min-w-0 items-center gap-0.5'>
        <span className='truncate text-section-label font-medium text-foreground'>
          Default
        </span>
        <ChevronDown
          aria-hidden='true'
          size={14}
          className='shrink-0 text-foreground-subtle'
        />
      </span>
    </div>
  );
}
