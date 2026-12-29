import { expect, it, vi } from 'vitest';
import { prepareCloseListener } from '../../src/earlyClose';
it('subscribes before the owner exists and forwards only after adoption', async () => {
  const sink = vi.fn(),
    stop = vi.fn();
  const subscribe = vi.fn(async (_receive: (v: unknown) => void) => stop);
  const acquire = prepareCloseListener(subscribe);
  expect(subscribe).toHaveBeenCalledTimes(1);
  const receive = subscribe.mock.calls[0]![0];
  receive(1);
  const release = await acquire(sink);
  receive(2);
  release();
  receive(3);
  expect(sink.mock.calls).toEqual([[2]]);
  expect(stop).toHaveBeenCalledOnce();
  await acquire(sink);
  expect(subscribe).toHaveBeenCalledTimes(2);
});
