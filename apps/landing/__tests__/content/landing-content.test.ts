import { describe, expect, it } from 'vitest';
import { landingCopy } from '../../src/content/landing-copy';

describe('landing content contract', () => {
  it('does not ship placeholder copy anywhere on the page', () => {
    const publishedCopy = [
      landingCopy.metadataTitle,
      landingCopy.metadataDescription,
      landingCopy.framer.navigation.action,
      landingCopy.framer.hero.title,
      landingCopy.framer.hero.utility,
      landingCopy.framer.hero.description,
      landingCopy.framer.hero.contactAction,
      landingCopy.framer.hero.editorAlt,
    ];

    for (const value of publishedCopy) {
      expect(value.toLowerCase()).not.toContain('lorem');
    }
  });

  it('deeply freezes the copy contract', () => {
    expect(Object.isFrozen(landingCopy)).toBe(true);
    expect(Object.isFrozen(landingCopy.framer.hero)).toBe(true);
    expect(Object.isFrozen(landingCopy.framer.navigation)).toBe(true);
  });

  it('defines the complete page data shape', () => {
    expect(Object.keys(landingCopy)).toEqual([
      'brandName',
      'metadataTitle',
      'metadataDescription',
      'navigationLabel',
      'skipLink',
      'framer',
    ]);
    expect(Object.keys(landingCopy.framer)).toEqual(['navigation', 'hero']);
    expect(landingCopy.framer.navigation).toEqual({ action: 'Join the waitlist' });
    expect(Object.keys(landingCopy.framer.hero)).toEqual([
      'title',
      'utility',
      'description',
      'contactAction',
      'contactHref',
      'editorAlt',
    ]);
  });
});
