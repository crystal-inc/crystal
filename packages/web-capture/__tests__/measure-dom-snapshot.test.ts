import { afterAll, expect, it } from 'vitest';
import { captureDomSnapshot } from '../src/dom-snapshot';
import { measureDomSnapshot } from '../src/measure-dom-snapshot';
import { closeBrowser, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';

afterAll(closeBrowser);

it('reads a large DOM measurement in bounded chunks without changing the editable tree', async () => {
  const page = await openPage(`<main>${'<p>Inter “Ą𝄞”</p>'.repeat(6)}</main>`);
  const host = playwrightTestHost(page);
  const options = {
    stateKey: 'snapshot',
    maxNodes: 100,
    maxHeight: 2_000,
    maxDepth: 128,
    maxSnapshotBytes: 2_000_000,
    layerChunkCharacters: 500,
  };
  try {
    const { layerChunkCharacters, ...measurement } = options;
    const direct = await host.evaluate(captureDomSnapshot, {
      ...measurement,
      stateKey: 'direct',
    });
    const measure = host.evaluate;
    const chunkSizes: number[] = [];
    host.evaluate = async <A, R>(
      fn: (arg: A) => R,
      arg: A,
    ): Promise<Awaited<R>> => {
      const answer = await measure<A, R>(fn, arg);
      if (typeof answer === 'string') chunkSizes.push(answer.length);
      return answer;
    };
    const chunked = await measureDomSnapshot(host, options, 2_000);

    expect(chunked).toEqual(direct);
    expect(chunkSizes.length).toBeGreaterThan(1);
    expect(Math.max(...chunkSizes)).toBe(layerChunkCharacters);
    expect(await page.evaluate(() => 'snapshot_layerJson' in globalThis)).toBe(
      false,
    );
  } finally {
    await page.close();
  }
});
