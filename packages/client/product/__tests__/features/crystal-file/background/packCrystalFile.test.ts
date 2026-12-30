import { expect, it } from 'vitest';
import { unpack } from '@repo/crystal-format';
import { packCrystalFileTask } from '@/features/crystal-file/background/packCrystalFile';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import { createBackgroundTaskRunner } from '@/shared/background/runBackgroundTask';
import { startFakeBackgroundWorker } from '../../../shared/background/_fakeBackgroundWorker';

it('writes the file in the worker and leaves the editor its pictures', async () => {
  const worker = startFakeBackgroundWorker(BACKGROUND_TASKS);
  const runner = createBackgroundTaskRunner({ start: () => worker });
  const image = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
  const font = {
    id: 'inter',
    family: 'Inter',
    weight: 400,
    italic: false,
    bytes: new Uint8Array([4, 5, 6]),
  };

  const file = await runner.run(packCrystalFileTask, {
    text: '<Crystal version="1"></Crystal>',
    images: new Map([['photo', image]]),
    fonts: [font],
  });

  expect(worker.received).toHaveLength(1);
  // The document goes on using the same bytes.
  expect([...image]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3]);
  const read = unpack(file);
  if (!read.ok) throw new Error(read.error);
  expect(read.bundle).toEqual({
    text: '<Crystal version="1"></Crystal>',
    images: new Map([['photo', image]]),
    fonts: [font],
  });
  runner.dispose();
});
