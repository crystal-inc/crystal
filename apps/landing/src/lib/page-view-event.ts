import { splitLocale } from '../i18n/locales';
import { pageIdPattern } from './download-event';
import {
  parseVisitAttribution,
  type VisitAttribution,
} from './visit-attribution';

export type PageViewEvent = {
  readonly pageId: string;
  /** The page's path alone: never its query or fragment. */
  readonly path: string;
  readonly attribution: VisitAttribution;
};

const pathPattern = /^\/[A-Za-z0-9._~\-/]{0,199}$/;

/** Invitation pages carry private receipts: they are never counted. */
export function isCountedPath(path: string): boolean {
  if (!pathPattern.test(path)) return false;
  const { path: unprefixed } = splitLocale(path);
  return unprefixed !== '/invite' && !unprefixed.startsWith('/invite/');
}

export function parsePageViewEvent(
  body: Record<string, unknown>,
): PageViewEvent | undefined {
  const { pageId, path } = body;
  if (typeof pageId !== 'string' || !pageIdPattern.test(pageId)) return;
  if (typeof path !== 'string' || !isCountedPath(path)) return;
  return { pageId, path, attribution: parseVisitAttribution(body.attribution) };
}
