'use client';

import { usePathname } from 'next/navigation';
import { createContext, use, type JSX, type ReactNode } from 'react';
import { landingCopy } from '../content/landing-copy';
import type { Copy } from '../content/i18n/copy-type';
import { DEFAULT_LOCALE, splitLocale, type Locale } from './locales';

type LocaleValue = { readonly locale: Locale; readonly copy: Copy };

/** English until a page says otherwise, as a component rendered on its own is. */
const LocaleContext = createContext<LocaleValue>({
  locale: DEFAULT_LOCALE,
  copy: landingCopy,
});

/**
 * The page's language and its words, for the client components under it.
 * The root layout gives its language's dictionary: the browser loads that
 * one and English (this context's default, and the docs' and blog's
 * registries), never the other four.
 */
export function LocaleProvider({
  locale,
  copy,
  children,
}: LocaleValue & { children: ReactNode }): JSX.Element {
  return <LocaleContext value={{ locale, copy }}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return use(LocaleContext).locale;
}

export function useCopy(): Copy {
  return use(LocaleContext).copy;
}

/** The page's path without its language: `/ja/docs/x` → `/docs/x`. */
export function usePagePath(): string {
  return splitLocale(usePathname() ?? '/').path;
}
