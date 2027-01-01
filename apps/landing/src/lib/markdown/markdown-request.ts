import { splitLocale, type Locale } from '../../i18n/locales';

/**
 * The page a `.md` address is the Markdown of (`/ja/pricing.md` → ja,
 * `/pricing`), whether or not there is one.
 */
export function readMarkdownAddress(
  pathname: string,
): { locale: Locale; path: string } | undefined {
  if (!pathname.endsWith('.md')) return undefined;
  // `/docs/index.md` is a common guess for `/docs.md`: both are answered.
  const page = pathname.slice(0, -'.md'.length).replace(/\/index$/, '');
  const { locale, path } = splitLocale(page || '/');
  return { locale, path };
}

/**
 * Whether a request asks for Markdown before HTML. Coding agents name
 * `text/markdown` in `Accept`, first or with the higher weight; browsers and
 * search engines never name it, and a bare wildcard is not asking for it.
 */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  const weights = new Map<string, number>();
  for (const entry of (accept ?? '').toLowerCase().split(',')) {
    const [type = '', ...parameters] = entry
      .split(';')
      .map((part) => part.trim());
    const quality = parameters.find((part) => part.startsWith('q='));
    weights.set(type, quality ? Number(quality.slice(2)) || 0 : 1);
  }
  const markdown = weights.get('text/markdown') ?? 0;
  return markdown > 0 && markdown >= (weights.get('text/html') ?? 0);
}
