import { isLocale, type Locale } from '../i18n/locales';
import {
  parseVisitAttribution,
  type VisitAttribution,
} from './visit-attribution';

const pageIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** What every landing event says about the visit it happened in. */
export type VisitDetails = {
  /** The page view's random id. */
  readonly pageId: string;
  readonly attribution: VisitAttribution;
  /** The language of the page. */
  readonly locale?: Locale;
};

/** Nothing without a page id; a field that is not ours is dropped. */
export function parseVisitDetails(
  body: Record<string, unknown>,
): VisitDetails | undefined {
  const { pageId, locale } = body;
  if (typeof pageId !== 'string' || !pageIdPattern.test(pageId)) return;
  return {
    pageId,
    attribution: parseVisitAttribution(body.attribution),
    ...(isLocale(locale) ? { locale } : {}),
  };
}
