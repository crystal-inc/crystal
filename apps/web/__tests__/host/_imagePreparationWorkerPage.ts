// The page `imagePreparationWorker.chromium.test.ts` loads: it starts the web
// build's real image preparation worker and has it prepare a PNG photo twice,
// the second time from the source it kept, then a WebP one.
import { createImagePreparationWorker } from '../../src/host/image-preparation/imagePreparationClient';
import type { ImagePreparationReply } from '../../src/host/image-preparation/imagePreparationProtocol';

type Answer = Extract<ImagePreparationReply, { type: 'answer' }>;

export interface PreparedSummary {
  native: [number, number];
  size: [number, number];
  pixelBytes: number;
  /** Red, green, blue of the middle pixel. */
  middle: [number, number, number];
}

async function photo(type: string): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(1600, 1200);
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'rgb(200, 40, 40)';
  context.fillRect(0, 0, 1600, 1200);
  const blob = await canvas.convertToBlob({ type, quality: 1 });
  if (blob.type !== type) throw new Error(`no ${type} encoder`);
  return blob.arrayBuffer();
}

function record(
  ticket: number,
  serial: number,
  width: number,
  height: number,
): Uint32Array {
  const words = new Uint32Array(16);
  words[0] = ticket;
  words[1] = serial; // asset
  words[2] = serial;
  words[6] = 0; // an exact target
  words[7] = width;
  words[8] = height;
  return words;
}

function summarize(result: ArrayBuffer): PreparedSummary {
  const head = new DataView(result);
  const word = (index: number) => head.getUint32(index * 4, true);
  const [w, h] = [word(2), word(3)];
  const start = (24 + word(5) + 3) & ~3;
  const pixels = new Uint8Array(result, start);
  const middle = ((h >> 1) * w + (w >> 1)) * 4;
  return {
    native: [word(0), word(1)],
    size: [w, h],
    pixelBytes: pixels.length,
    middle: [pixels[middle]!, pixels[middle + 1]!, pixels[middle + 2]!],
  };
}

async function prepare(): Promise<(PreparedSummary | null)[]> {
  const worker = createImagePreparationWorker();
  const answers = new Map<number, (answer: Answer) => void>();
  worker.onmessage = ({ data }) => {
    if (data.type === 'answer') answers.get(data.ticket)?.(data);
  };
  const ask = (
    ticket: number,
    serial: number,
    size: [number, number],
    bytes: ArrayBuffer | null,
  ) =>
    new Promise<Answer>((done) => {
      answers.set(ticket, done);
      worker.postMessage(
        { type: 'run', ticket, record: record(ticket, serial, ...size), bytes },
        bytes ? [bytes] : [],
      );
    });
  const first = await ask(1, 42, [400, 300], await photo('image/png'));
  // No bytes: the worker prepares this from the source it kept.
  const second = await ask(2, 42, [160, 120], null);
  const webp = await ask(3, 43, [400, 300], await photo('image/webp'));
  worker.terminate();
  return [first, second, webp].map((answer) =>
    answer.result ? summarize(answer.result) : null,
  );
}

(globalThis as unknown as { __prepare: typeof prepare }).__prepare = prepare;
