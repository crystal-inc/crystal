import { notFound } from 'next/navigation';
import { isLocale, type Locale } from './locales';

/** A route's `[locale]` segment, as every page and layout under it reads it. */
export type LocaleParams = { params: Promise<{ locale: string }> };

/** The page's language; a segment that is none of ours is a 404. */
export async function pageLocale(
  params: LocaleParams['params'],
): Promise<Locale> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return locale;
}
