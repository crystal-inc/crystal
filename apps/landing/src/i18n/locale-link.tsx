'use client';

import Link from 'next/link';
import type { ComponentProps, JSX } from 'react';
import { useLocale } from './locale-context';
import { localizePath } from './locales';

/**
 * A link to one of the site's pages, in the page's language: `/pricing`
 * goes to `/ja/pricing` on a Japanese page. Data and copy keep plain paths.
 */
export function LocaleLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }): JSX.Element {
  return <Link {...props} href={localizePath(useLocale(), href)} />;
}
