import { useState } from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RestInSlices } from '@/shared/components/RestInSlices';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The slices a list of `items` is drawn in, each taking `cost(count)` ms. */
async function slices(items: number, cost: (count: number) => number) {
  vi.useFakeTimers();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const drawn: number[] = [];
  function List() {
    const [left, setLeft] = useState(items);
    return left > 0 ? (
      <RestInSlices
        onDraw={(count) => {
          flushSync(() => setLeft(left - count));
          drawn.push(Math.min(count, left));
          now += cost(count);
        }}
      />
    ) : null;
  }
  render(<List />);
  for (let frame = 0; frame < items; frame++)
    await act(() => vi.advanceTimersByTimeAsync(17));
  expect(drawn.reduce((sum, count) => sum + count, 0)).toBe(items);
  return drawn;
}

it('draws a long list in few slices while they are short', async () => {
  const drawn = await slices(400, (count) => 1 + count / 10);
  expect(drawn.length).toBeLessThanOrEqual(8);
});

it('does not fall to single items when every slice costs a pass over the list', async () => {
  const drawn = await slices(300, (count) => 20 + count);
  expect(drawn.length).toBeLessThanOrEqual(300 / 4);
});

it('goes back to short slices when the items turn out slow', async () => {
  let before = 0;
  const drawn = await slices(200, (count) => {
    before += count;
    return before < 100 ? 1 : 10 * count;
  });
  expect(drawn.at(-1)).toBe(4);
});

it('asks again for the same items when the list cannot take them now', () => {
  vi.useFakeTimers();
  const asked: number[] = [];
  render(
    <RestInSlices
      onDraw={(count) => {
        asked.push(count);
        return asked.length > 5;
      }}
    />,
  );
  for (let frame = 0; frame < 7; frame++) vi.advanceTimersByTime(17);
  expect(asked).toEqual([4, 4, 4, 4, 4, 4, 8]);
});
