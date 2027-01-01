import { isLocale } from '../../../../i18n/locales';
import {
  missingMarkdown,
  pageMarkdown,
} from '../../../../lib/markdown/page-markdown';
import { siteUrl } from '../../../../lib/seo';

type Params = { params: Promise<{ locale: string; path?: string[] }> };

/**
 * A page's Markdown. Never at this address: proxy.ts sends here what asked
 * for a page with `.md` after it, or with `Accept: text/markdown`.
 */
export async function GET(_: Request, { params }: Params): Promise<Response> {
  const { locale, path: segments = [] } = await params;
  const path = `/${segments.join('/')}`;
  const markdown = isLocale(locale)
    ? await pageMarkdown(path, locale)
    : undefined;
  const headers = {
    'content-type': 'text/markdown; charset=utf-8',
    vary: 'Accept',
  };
  if (!markdown || !isLocale(locale)) {
    return new Response(missingMarkdown(), { status: 404, headers });
  }
  return new Response(markdown, {
    headers: {
      ...headers,
      // The same page twice, as search engines read it: the HTML is the one.
      link: `<${siteUrl(path, locale)}>; rel="canonical"`,
    },
  });
}
