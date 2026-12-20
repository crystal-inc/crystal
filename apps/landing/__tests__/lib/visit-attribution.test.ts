import { describe, expect, it } from 'vitest';
import {
  acquisitionSource,
  parseVisitAttribution,
  readVisitAttribution,
} from '../../src/lib/visit-attribution';

const site = { hostname: 'crystal.design', search: '' };

describe('visit attribution', () => {
  it('keeps only the referring domain, never the URL', () => {
    expect(
      readVisitAttribution(site, 'https://www.github.com/org/repo?token=1'),
    ).toEqual({ referringDomain: 'github.com' });
  });

  it('drops IP literals in the browser and at the Worker boundary', () => {
    expect(readVisitAttribution(site, 'https://192.0.2.3/private')).toEqual({});
    expect(parseVisitAttribution({ referringDomain: '192.0.2.3' })).toEqual({});
    expect(parseVisitAttribution({ referringDomain: '[2001:db8::1]' })).toEqual(
      {},
    );
    expect(parseVisitAttribution({ utmSource: '192.0.2.3' })).toEqual({});
  });

  it('ignores a referrer from the site itself and an empty one', () => {
    expect(
      readVisitAttribution(site, 'https://crystal.design/pricing'),
    ).toEqual({});
    expect(readVisitAttribution(site, '')).toEqual({});
  });

  it('reads UTM tags and drops anything that is not a plain tag', () => {
    expect(
      readVisitAttribution(
        {
          ...site,
          search:
            '?utm_source=Twitter&utm_medium=social&utm_campaign=a%20b&ref=x',
        },
        '',
      ),
    ).toEqual({ utmSource: 'twitter', utmMedium: 'social' });
    expect(
      parseVisitAttribution({
        referringDomain: 'https://evil.example/path',
        utmSource: 'x'.repeat(65),
      }),
    ).toEqual({});
  });

  it.each([
    [{}, 'direct'],
    [{ referringDomain: 't.co' }, 'x'],
    [{ referringDomain: 'news.ycombinator.com' }, 'hackernews'],
    [{ referringDomain: 'google.co.uk' }, 'google'],
    [{ referringDomain: 'blog.example.com' }, 'example'],
    [{ referringDomain: 'app.weboreel.com' }, 'weboreel'],
    [{ referringDomain: 'me.muz.li' }, 'muzli'],
    [{ referringDomain: 'bit.ly' }, 'bitly'],
    [{ referringDomain: 'news.bbc.co.uk' }, 'bbc'],
    [
      { utmSource: 'weboreel', referringDomain: 'app.weboreel.com' },
      'weboreel',
    ],
    [{ utmSource: 'muzli', referringDomain: 'me.muz.li' }, 'muzli'],
    [{ utmSource: 'x.com' }, 'x'],
    [{ utmSource: 'weboreel.com' }, 'weboreel'],
    [{ utmSource: 'twitter', referringDomain: 'github.com' }, 'x'],
    [{ utmSource: 'newsletter' }, 'newsletter'],
    [{ utmSource: 'constructor' }, 'constructor'],
    [{ utmSource: '__proto__' }, '__proto__'],
  ])('names %o as %s', (attribution, source) => {
    expect(acquisitionSource(attribution)).toBe(source);
  });
});
