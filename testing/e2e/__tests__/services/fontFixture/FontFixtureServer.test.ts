import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';

import {
  LOBSTER_FONT_SHA256,
  SECONDARY_FONT_SHA256,
  createFontFixtureServer,
} from '../../../services/fontFixture/FontFixtureServer.ts';

const fixturePath = resolve(
  import.meta.dirname,
  '../../../fixtures/fonts/lobster-latin-400-normal.ttf',
);
const secondaryFixturePath = resolve(
  import.meta.dirname,
  '../../../../../packages/render-core/src/text/text_fonts/Inter-Regular.ttf',
);

test('serves a no-store Fontsource metadata and binary cold path', async () => {
  const server = createFontFixtureServer({
    port: 0,
    fixturePath,
    expectedSha256: LOBSTER_FONT_SHA256,
    secondaryFixturePath,
    expectedSecondarySha256: SECONDARY_FONT_SHA256,
  });
  const { baseUrl } = await server.start();

  try {
    const initial = await fetch(`${baseUrl}/status`).then((response) =>
      response.json(),
    );
    assert.deepEqual(initial, { metadataRequests: 0, fontRequests: 0 });

    const metadata = await fetch(`${baseUrl}/v1/fonts/lobster`);
    assert.equal(metadata.status, 200);
    assert.equal(metadata.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await metadata.json(), {
      subsets: ['latin', 'cyrillic'],
      unicodeRange: { latin: 'U+0000-00FF', cyrillic: 'U+0400-04FF' },
    });

    const binary = await fetch(
      `${baseUrl}/fonts/lobster/latin-400-normal.ttf`,
    );
    assert.equal(binary.status, 200);
    assert.equal(binary.headers.get('cache-control'), 'no-store');
    assert.equal(binary.headers.get('access-control-allow-origin'), '*');
    assert.equal((await binary.arrayBuffer()).byteLength, 102_952);

    const secondary = await fetch(
      `${baseUrl}/fonts/lobster/cyrillic-400-normal.ttf`,
    );
    assert.equal(secondary.status, 200);
    assert.equal(secondary.headers.get('cache-control'), 'no-store');
    assert.equal((await secondary.arrayBuffer()).byteLength, 862_936);

    const after = await fetch(`${baseUrl}/status`).then((value) =>
      value.json(),
    );
    assert.deepEqual(after, { metadataRequests: 1, fontRequests: 2 });
  } finally {
    await server.stop();
  }
});

test('rejects a font fixture whose bytes no longer match the pinned digest', async () => {
  const server = createFontFixtureServer({
    port: 0,
    fixturePath,
    expectedSha256: '0'.repeat(64),
  });

  await assert.rejects(server.start(), /font fixture digest/i);
});
