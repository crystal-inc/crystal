import { expect, it } from 'vitest';
import { GET } from '../../../../src/app/api/umami/route';

const script = 'https://crystal.design/api/umami';

it.each(['sec-gpc', 'dnt'])(
  'does not load the tracker with %s, even for header-only signals',
  (header) => {
    const response = GET(new Request(script, { headers: { [header]: '1' } }));
    expect(response.status).toBe(204);
    expect(response.headers.has('location')).toBe(false);
    expect(response.headers.get('cache-control')).toBe('no-store');
  },
);

it('allows the production tracker without caching a previous visitor’s choice', () => {
  const response = GET(new Request(script));
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(
    'https://cloud.umami.is/script.js',
  );
  expect(response.headers.get('cache-control')).toBe('no-store');
});
