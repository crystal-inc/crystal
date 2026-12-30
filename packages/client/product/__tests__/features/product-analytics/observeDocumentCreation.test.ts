import { beforeEach, expect, it, vi } from 'vitest';
import { bindDocumentCreation } from '@/features/product-analytics/core/observeDocumentCreation';

const tracker = vi.hoisted(() => ({
  bind: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  bindProductTracker: tracker.bind,
}));

beforeEach(() => {
  tracker.send.mockReset();
  tracker.bind.mockReset().mockReturnValue(tracker.send);
});

it('binds the initiating account and records a creation once, even after setup completes', () => {
  const created = bindDocumentCreation('duplicate');
  expect(tracker.bind).toHaveBeenCalledOnce();
  expect(tracker.send).not.toHaveBeenCalled();
  created();
  created();
  expect(tracker.send.mock.calls).toEqual([
    [{ type: 'document.created', origin: 'duplicate' }],
  ]);
});

it('does not track an unclassified infrastructure creation', () => {
  bindDocumentCreation()();
  expect(tracker.bind).not.toHaveBeenCalled();
  expect(tracker.send).not.toHaveBeenCalled();
});

it('cannot make product creation fail, even if analytics throws', () => {
  tracker.send.mockImplementationOnce(() => {
    throw new Error('analytics failed');
  });
  const created = bindDocumentCreation('web');
  expect(created).not.toThrow();
  expect(created).not.toThrow();
  expect(tracker.send).toHaveBeenCalledOnce();
  tracker.bind.mockImplementationOnce(() => {
    throw new Error('analytics unavailable');
  });
  expect(() => bindDocumentCreation('figma')()).not.toThrow();
});
