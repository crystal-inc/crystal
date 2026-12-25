import { type ComponentPropsWithoutRef, type JSX } from 'react';
import { Search } from '../icons';
import { FIELD_SURFACE_CLASS } from '../inputs/fieldSurface';

/** The search field over a `MenuCard`'s rows, raised like every other field. */
export function MenuSearch({
  'aria-label': ariaLabel,
  ...props
}: Omit<ComponentPropsWithoutRef<'input'>, 'className'> & {
  'aria-label': string;
}): JSX.Element {
  return (
    <label
      className={`mb-1 flex h-[30px] shrink-0 items-center gap-2 rounded-[8px] px-2 text-app-label-muted ${FIELD_SURFACE_CLASS}`}
    >
      <Search
        aria-hidden='true'
        size={14}
        strokeWidth={1.5}
        className='shrink-0'
      />
      <input
        type='text'
        autoComplete='off'
        placeholder={ariaLabel}
        {...props}
        aria-label={ariaLabel}
        className='min-w-0 flex-1 appearance-none bg-transparent text-body text-foreground outline-none placeholder:text-app-label-muted'
      />
    </label>
  );
}
