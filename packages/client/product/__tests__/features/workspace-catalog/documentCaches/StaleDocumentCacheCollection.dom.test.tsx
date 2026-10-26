import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StaleDocumentCacheCollection } from '@/features/workspace-catalog/documentCaches/StaleDocumentCacheCollection';

const collected = vi.hoisted(() => vi.fn(async () => {}));
vi.mock(
  '@/features/workspace-catalog/documentCaches/collectStaleDocumentCaches',
  () => ({ collectStaleDocumentCaches: collected }),
);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('cancels the ended session and collects only for the current keyed owner', async () => {
  const tasks: (() => void)[] = [];
  vi.stubGlobal('requestIdleCallback', (task: () => void) => tasks.push(task));
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  const first = {
    endpoint: 'https://api.example.test/',
    accountId: 'account',
    sessionId: 'first',
  };
  const second = { ...first, sessionId: 'second' };
  const view = render(
    <StaleDocumentCacheCollection key='first' owner={first} />,
  );
  view.rerender(<StaleDocumentCacheCollection key='second' owner={second} />);
  await act(async () => {
    tasks[0]!();
  });
  expect(collected).not.toHaveBeenCalled();
  await act(async () => {
    tasks[1]!();
  });
  expect(collected).toHaveBeenCalledOnce();
  expect(collected).toHaveBeenCalledWith(
    expect.objectContaining({ current: second }),
  );
  view.unmount();
});
