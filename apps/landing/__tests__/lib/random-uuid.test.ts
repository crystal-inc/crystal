import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDownloadEvent } from '../../src/lib/download-event';
import { randomUuid } from '../../src/lib/random-uuid';

const V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('randomUuid', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('makes a v4 id where randomUUID is missing, as on a plain-http page', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });

    const ids = new Set(Array.from({ length: 50 }, randomUuid));

    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(V4);
      expect(
        parseDownloadEvent({ event: 'download_page_viewed', pageId: id }),
      ).toEqual({
        event: 'download_page_viewed',
        view: 'download',
        pageId: id,
        attribution: {},
      });
    }
  });

  it('uses the browser’s own where it has one', () => {
    expect(randomUuid()).toMatch(V4);
  });
});
