import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createInterFontResolver } from '../fontResolver';

describe('createInterFontResolver', () => {
  let resolver: ReturnType<typeof createInterFontResolver>;

  beforeEach(() => {
    resolver = createInterFontResolver();
    vi.restoreAllMocks();
  });

  it('returns null for non-matching family (case-insensitive Inter only)', async () => {
    expect(await resolver('Arial')).toBeNull();
  });

  it('fetches the Inter .ttf URL from Google Fonts API and returns ArrayBuffer', async () => {
    const fakeCss = `@font-face { font-family: 'Inter'; src: url(https://fonts.gstatic.com/s/inter/v1/file.ttf) format('truetype'); }`;
    const fakeBuffer = new ArrayBuffer(8);
    const fetchSpy = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(fakeCss, { headers: { 'content-type': 'text/css' } }))
      .mockResolvedValueOnce(new Response(fakeBuffer));

    const bytes = await resolver('Inter');
    expect(bytes).toStrictEqual(fakeBuffer);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('returns the cached buffer on second call without re-fetching', async () => {
    const fakeCss = `src: url(https://fonts.gstatic.com/s/inter/v1/file.ttf)`;
    const fakeBuffer = new ArrayBuffer(8);
    const fetchSpy = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(fakeCss))
      .mockResolvedValueOnce(new Response(fakeBuffer));

    const first = await resolver('Inter');
    const second = await resolver('Inter');
    expect(second).toBe(first); // same cached object
    expect(fetchSpy).toHaveBeenCalledTimes(2); // only first call fetched
  });

  it('returns null when CSS fetch fails (non-ok response)', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await resolver('Inter')).toBeNull();
  });

  it('returns null when CSS has no parseable font URL', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce(new Response('@font-face { font-family: "Inter"; }'));
    expect(await resolver('Inter')).toBeNull();
  });

  it('returns null when font binary fetch fails', async () => {
    vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('src: url(https://fonts.gstatic.com/file.ttf)'))
      .mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await resolver('Inter')).toBeNull();
  });
});
