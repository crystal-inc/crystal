import { expect, it, vi } from 'vitest';
import { createNativeBackgroundWork } from '../../src/host/backgroundWork';

it('releases each hold by its own id, after the shell took it', async () => {
  let taken: (() => void) | undefined;
  const invoke = vi.fn(
    (command: string, _args: { id: number }) =>
      new Promise<void>((resolve) => {
        if (command === 'hold_background_work' && !taken) taken = resolve;
        else resolve();
      }),
  );
  const hold = createNativeBackgroundWork(invoke);
  const releaseFirst = hold();
  const releaseSecond = hold();
  releaseFirst();
  releaseSecond();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('release_background_work', { id: 2 }),
  );
  expect(invoke).not.toHaveBeenCalledWith('release_background_work', { id: 1 });
  taken?.();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('release_background_work', { id: 1 }),
  );
});

it('leaves the work running when the shell refuses', async () => {
  const invoke = vi.fn().mockRejectedValue(new Error('not allowed'));
  createNativeBackgroundWork(invoke)()();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
});
