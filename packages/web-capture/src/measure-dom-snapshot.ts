import type { CaptureHost } from './capture-host';
import { withinMs } from './capture-deadline';
import { captureDomSnapshot, type DomSnapshotOptions } from './dom-snapshot';

/** Leave room below WebKit's IPC byte ceiling for UTF-8 and JSON string escaping. */
const DOM_LAYER_CHUNK_CHARACTERS = 4_000_000;

/** Self-contained: this runs inside the same page that measured the DOM. */
function readLayerChunk({
  key,
  offset,
  length,
}: {
  key: string;
  offset: number;
  length: number;
}): string {
  const state = globalThis as unknown as Record<string, unknown>;
  const slot = `${key}_layerJson`;
  const layers = state[slot];
  if (typeof layers !== 'string')
    throw new Error('Missing DOM snapshot layers');
  const chunk = layers.slice(offset, offset + length);
  if (offset + length >= layers.length) delete state[slot];
  return chunk;
}

/** Read large measured trees in order without remeasuring or changing layer indices. */
export async function measureDomSnapshot(
  host: CaptureHost,
  options: DomSnapshotOptions,
  measurementMs: number,
  chunkReadMs = measurementMs,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const layerChunkCharacters =
    options.layerChunkCharacters ?? DOM_LAYER_CHUNK_CHARACTERS;
  const { layerJsonCharacters, ...snapshot } = await withinMs(
    host.evaluate(captureDomSnapshot, { ...options, layerChunkCharacters }),
    measurementMs,
    'measure rendered DOM',
  );
  signal?.throwIfAborted();
  if (layerJsonCharacters === undefined) return snapshot;

  const chunks: string[] = [];
  for (
    let offset = 0;
    offset < layerJsonCharacters;
    offset += layerChunkCharacters
  ) {
    const length = Math.min(layerChunkCharacters, layerJsonCharacters - offset);
    const chunk = await withinMs(
      host.evaluate(readLayerChunk, { key: options.stateKey, offset, length }),
      chunkReadMs,
      'read measured DOM layers',
    );
    signal?.throwIfAborted();
    if (chunk.length !== length)
      throw new Error('Incomplete DOM snapshot layers');
    chunks.push(chunk);
  }
  return {
    ...snapshot,
    layers: JSON.parse(chunks.join('')) as typeof snapshot.layers,
  };
}
