import { describe, expect, it } from 'vitest';
import { landingCopy } from '../landing-copy';
import {
  galleryVisuals,
  platformVisuals,
  proofVisuals,
  workflowVisuals,
} from '../landing-visuals';

const vocabulary = new Set([
  'crystal', 'lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur',
  'adipiscing', 'elit', 'sed', 'do', 'eiusmod', 'tempor', 'incididunt',
  'ut', 'labore', 'et', 'dolore', 'magna', 'aliqua', 'join', 'waitlist',
]);

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

describe('landing content contract', () => {
  it('keeps every DOM-copy token inside the approved vocabulary', () => {
    const tokens = collectStrings(landingCopy).flatMap(
      (value) => value.toLowerCase().match(/[a-z]+/g) ?? [],
    );
    for (const token of tokens) expect(vocabulary.has(token), token).toBe(true);
  });

  it('enumerates and deeply freezes the long-form copy contract', () => {
    expect(Object.keys(landingCopy)).toContain('framer');
    expect(Object.isFrozen(landingCopy.framer.workflow.chapters[0])).toBe(true);
  });

  it('uses only approved truthful product sources', () => {
    const visuals = [
      ...workflowVisuals.flatMap((visual) =>
        visual.kind === 'single'
          ? [visual.crop]
          : [visual.editor, visual.agent],
      ),
      ...platformVisuals.flatMap((visual) =>
        visual.kind === 'product' ? [visual.crop] : [],
      ),
      ...galleryVisuals.filter((item) => item.kind === 'product'),
      ...proofVisuals.flatMap((visual) => {
        if (visual.kind === 'process') return visual.states;
        if (visual.kind === 'professional') return [visual.crop];
        return visual.fragments;
      }),
    ];
    for (const visual of visuals) {
      expect(['/crystal-editor.png', '/crystal-agent.png']).toContain(visual.src);
    }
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
    expect(landingCopy.framer.wordmarks).toHaveLength(8);
    expect(landingCopy.framer.navigation).toEqual({
      secondary: 'Lorem ipsum',
      action: 'Join waitlist',
    });
    expect(landingCopy.framer.workflow.chapters).toHaveLength(4);
    expect(landingCopy.framer.platform.tiles).toHaveLength(10);
    expect(landingCopy.framer.gallery.tiles).toHaveLength(8);
    expect(landingCopy.framer.proof.chapters).toHaveLength(3);
    expect(landingCopy.framer.proof.sequenceCaptions).toHaveLength(3);
    expect(workflowVisuals.map((visual) => visual.kind)).toEqual([
      'single',
      'single',
      'single',
      'connection',
    ]);
    expect(platformVisuals.map((visual) => visual.kind)).toEqual([
      'product',
      'product',
      'product',
      'abstract',
      'abstract',
      'abstract',
      'product',
      'product',
      'abstract',
      'abstract',
    ]);
    expect(proofVisuals.map((visual) => visual.kind)).toEqual([
      'process',
      'professional',
      'community',
    ]);
  });
});
