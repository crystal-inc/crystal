import type { ReactNode } from 'react';

/**
 * A section's empty state. Deliberately quieter than `CollectionEmpty`: that
 * one owns a whole page and states a title, which on the dashboard would be a
 * second heading directly under the section's own.
 */
export function SectionEmpty({ children }: { children: ReactNode }) {
  return (
    <p className='text-section-label text-foreground-muted'>{children}</p>
  );
}
