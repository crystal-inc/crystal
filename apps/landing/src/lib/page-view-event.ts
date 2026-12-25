import { isLocale } from '../i18n/locales';
import { parseVisitDetails, type VisitDetails } from './visit-details';

export type PageViewEvent = VisitDetails & {
  /** The page's path alone: never its query or fragment. */
  readonly path: string;
};

const pathPattern = /^\/[A-Za-z0-9._~\-/]{0,199}$/;

/** Invitation pages carry private receipts: they are never counted. */
export function isCountedPath(path: string): boolean {
  if (!pathPattern.test(path) || path.includes('//')) return false;
  const segments = path.slice(1).split('/');
  if (segments.includes('.') || segments.includes('..')) return false;
  const [first, second] = segments;
  return (
    first !== 'invite' && !(first && isLocale(first) && second === 'invite')
  );
}

export function parsePageViewEvent(
  body: Record<string, unknown>,
): PageViewEvent | undefined {
  const { path } = body;
  const visit = parseVisitDetails(body);
  if (!visit) return;
  if (typeof path !== 'string' || !isCountedPath(path)) return;
  return { ...visit, path };
}
