import { describe, expect, it } from 'vitest';
import { resolveImageSrc } from '@/features/web-import/convert/convertImage';
import { SAMPLE_ASSET_DATA_URL, SAMPLE_ASSET_ID, sampleTree } from './fixtures/sampleTree';

describe('resolveImageSrc', () => {
  it('resolves an asset id to its data URL', () => {
    expect(resolveImageSrc(SAMPLE_ASSET_ID, sampleTree.assets)).toBe(SAMPLE_ASSET_DATA_URL);
  });

  it('returns null when the asset id is not in the asset list', () => {
    expect(resolveImageSrc('missing', sampleTree.assets)).toBeNull();
  });

  it('returns null for an empty asset list', () => {
    expect(resolveImageSrc(SAMPLE_ASSET_ID, [])).toBeNull();
  });
});
