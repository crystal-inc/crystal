import { useLocale } from '../i18n/locale-context';
import { useVisitAttribution } from './visit-attribution';

/** What a landing event says about its visit, beside its page id. */
export function useVisitDetails() {
  return { attribution: useVisitAttribution(), locale: useLocale() };
}
