import { describe, expect, it } from 'vitest';
import {
  apiContract,
  imageSearchContract,
  ImageSearchInputSchema,
  StockImageWireSchema,
} from '../../src';

const image = {
  resultId: 'pexels-123',
  description: 'Coffee',
  width: 100,
  height: 200,
  avgColor: '#aabbcc',
  photographer: 'Ada',
  photographerUrl: 'https://www.pexels.com/@ada/',
  pageUrl: 'https://www.pexels.com/photo/123/',
  originalUrl: 'https://images.pexels.com/photos/123/a.jpg',
  thumbnailUrl: 'https://images.pexels.com/photos/123/a.jpg?w=320',
};
describe('query-only image-search contract', () => {
  it('registers a query-only input trimmed to 1–120 characters', () => {
    expect(apiContract.imageSearch).toBe(imageSearchContract);
    expect(ImageSearchInputSchema.parse({ query: ' coffee ' })).toEqual({
      query: 'coffee',
    });
    for (const query of ['', '   ', 'a'.repeat(121)])
      expect(ImageSearchInputSchema.safeParse({ query }).success).toBe(false);
  });
  it.each([
    'documentId',
    'sessionId',
    'content',
    'url',
    'headers',
    'count',
    'orientation',
  ])('refuses extra %s', (key) => {
    expect(
      ImageSearchInputSchema.safeParse({ query: 'coffee', [key]: 'private' })
        .success,
    ).toBe(false);
  });
  it('preserves every stock-image metadata field', () => {
    expect(StockImageWireSchema.parse(image)).toEqual(image);
  });
  it.each([
    'not-a-url',
    'http://images.pexels.com/a.jpg',
    'https://images.pexels.com.evil.test/a.jpg',
    'https://user:pass@images.pexels.com/a.jpg',
    'https://images.pexels.com:444/a.jpg',
    'https://evil.test/a.jpg',
  ])('refuses non-provider image URL %s', (url) => {
    expect(
      StockImageWireSchema.safeParse({ ...image, originalUrl: url }).success,
    ).toBe(false);
  });
  it('pins provenance links to the Pexels page host', () => {
    expect(
      StockImageWireSchema.safeParse({ ...image, pageUrl: image.originalUrl })
        .success,
    ).toBe(false);
    expect(
      StockImageWireSchema.safeParse({
        ...image,
        photographerUrl: 'https://evil.test/',
      }).success,
    ).toBe(false);
  });
});
