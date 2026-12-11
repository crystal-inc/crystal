import { describe, expect, it } from 'vitest';
import {
  localeForCountry,
  localizePath,
  splitLocale,
} from '../../src/i18n/locales';

describe('locales', () => {
  it('reads a language in the countries that read it, English elsewhere', () => {
    expect(localeForCountry('JP')).toBe('ja');
    expect(localeForCountry('br')).toBe('pt');
    expect(localeForCountry('MX')).toBe('es');
    expect(localeForCountry('CN')).toBe('zh');
    expect(localeForCountry('IN')).toBe('hi');
    // Traditional Chinese is not one of ours.
    expect(localeForCountry('TW')).toBe('en');
    expect(localeForCountry('PL')).toBe('en');
    expect(localeForCountry(null)).toBe('en');
    expect(localeForCountry('XX')).toBe('en');
  });

  it('prefixes every language but English, and never the legal pages', () => {
    expect(localizePath('en', '/pricing')).toBe('/pricing');
    expect(localizePath('ja', '/pricing')).toBe('/ja/pricing');
    expect(localizePath('ja', '/')).toBe('/ja');
    expect(localizePath('es', '/docs#editor')).toBe('/es/docs#editor');
    expect(localizePath('pt', '/terms')).toBe('/terms');
    expect(localizePath('zh', '/privacy#cookies')).toBe('/privacy#cookies');
    expect(localizePath('hi', 'https://github.com')).toBe('https://github.com');
    expect(localizePath('hi', '#faq')).toBe('#faq');
  });

  it('splits a path into its language and the page', () => {
    expect(splitLocale('/ja/docs/editor/vectors')).toEqual({
      locale: 'ja',
      path: '/docs/editor/vectors',
    });
    expect(splitLocale('/ja')).toEqual({ locale: 'ja', path: '/' });
    expect(splitLocale('/pricing')).toEqual({ locale: 'en', path: '/pricing' });
    expect(splitLocale('/')).toEqual({ locale: 'en', path: '/' });
    // A page whose name starts like a language is not one.
    expect(splitLocale('/javascript')).toEqual({
      locale: 'en',
      path: '/javascript',
    });
  });
});
