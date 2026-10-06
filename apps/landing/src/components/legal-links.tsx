import Link from 'next/link';
import type { JSX } from 'react';

const LEGAL_LINKS = [
  { href: '/terms', label: 'terms' },
  { href: '/privacy', label: 'privacy' },
] as const;

export function LegalLinks(): JSX.Element {
  return (
    <nav
      aria-label='Legal'
      className='landing-container flex justify-end gap-4 py-6 text-xs text-muted'
      data-tour-chrome
    >
      {LEGAL_LINKS.map(({ href, label }) => (
        <Link
          className='underline-offset-4 hover:text-ink hover:underline'
          href={href}
          key={href}
          prefetch={false}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
