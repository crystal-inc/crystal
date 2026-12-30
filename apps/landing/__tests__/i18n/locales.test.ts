import { describe, expect, it } from 'vitest';
import {
  localeForLanguages,
  localizePath,
  splitLocale,
} from '../../src/i18n/locales';

describe('locales', () => {
  it('takes the first of our languages a browser lists, else English', () => {
    expect(localeForLanguages('ja')).toBe('ja');
    expect(localeForLanguages('es-MX,es;q=0.9,en;q=0.8')).toBe('es');
    expect(localeForLanguages('pt-PT')).toBe('pt');
    expect(localeForLanguages('HI-IN')).toBe('hi');
    expect(localeForLanguages('pl-PL,pl;q=0.9,en-US;q=0.8,es;q=0.7')).toBe(
      'en',
    );
    expect(localeForLanguages('pl,es;q=0.9,en;q=0.8')).toBe('es');
    // By weight, not by place; a weight of nothing is a refusal.
    expect(localeForLanguages('en;q=0.5, ja;q=0.9')).toBe('ja');
    expect(localeForLanguages('es;q=0, pl')).toBe('en');
    for (const none of ['pl', 'fil', 'eso', '*', '', ';;,,q=', null, undefined])
      expect(localeForLanguages(none), String(none)).toBe('en');
  });

  it('gives Simplified Chinese only to who reads it', () => {
    for (const simplified of [
      'zh-CN,zh;q=0.9,en;q=0.8',
      'zh',
      'zh-SG',
      'zh-Hans-HK',
      'zh-TW,zh-CN;q=0.9',
    ])
      expect(localeForLanguages(simplified), simplified).toBe('zh');
    // What Chrome sends in Taiwan: the plain zh is Traditional too.
    expect(localeForLanguages('zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7')).toBe(
      'en',
    );
    expect(localeForLanguages('zh-HK,zh;q=0.9,ja;q=0.8')).toBe('ja');
    expect(localeForLanguages('zh-Hant-MO')).toBe('en');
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
