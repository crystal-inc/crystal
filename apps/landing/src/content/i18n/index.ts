import type { Locale } from '../../i18n/locales';
import { landingCopy } from '../landing-copy';
import type { Copy } from './copy-type';
import { es } from './es';
import { hi } from './hi';
import { ja } from './ja';
import { pt } from './pt';
import { zh } from './zh';

/**
 * Every language's words, for the server. A client component reads its
 * language's words from the page (i18n/locale-context.tsx) and never imports
 * this, so a browser loads the page's language and English, not all six.
 */
const DICTIONARIES: Readonly<Record<Locale, Copy>> = {
  en: landingCopy,
  zh,
  hi,
  ja,
  es,
  pt,
};

export function getCopy(locale: Locale): Copy {
  return DICTIONARIES[locale];
}
