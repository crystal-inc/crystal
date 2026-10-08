import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppUsageEvent, UsageSurface } from '@repo/api-contracts';
import { AccountUsageReporter } from '../../../src/features/app-usage/AccountUsageReporter';
const transport = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('@/shared/api/client', () => ({
  apiClient: { appUsage: { record: transport.record } },
}));
let focused = false;
let visibility = 'visible';
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'],
  });
  focused = false;
  visibility = 'visible';
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility as DocumentVisibilityState,
  );
  transport.record
    .mockReset()
    .mockImplementation((input: { events: AppUsageEvent[] }) =>
      Promise.resolve({ accepted: input.events.length }),
    );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function events(): AppUsageEvent[] {
  return transport.record.mock.calls.flatMap(([input]) => input.events);
}
describe('account reporter lifecycle', () => {
  it('does not open until focused; reads the surface at sampling time and closes on cleanup', async () => {
    let surface: UsageSurface = 'account';
    const view = render(
      <AccountUsageReporter
        getSurface={() => surface}
        isCurrentAccount={() => true}
      />,
    );
    expect(events()).toEqual([]);
    focused = true;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(events()[0]).toMatchObject({ kind: 'opened', surface: 'account' });
    surface = 'onboarding';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(events()[1]).toMatchObject({
      kind: 'heartbeat',
      surface: 'account',
      foregroundMsDelta: 60000,
      activeMsDelta: 0,
    });
    expect(events()[2]).toMatchObject({
      kind: 'heartbeat',
      surface: 'onboarding',
      foregroundMsDelta: 0,
    });
    await act(async () => {
      view.unmount();
    });
    expect(events().at(-1)?.kind).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('reports product entry immediately through the surface subscription and cleans it up', async () => {
    focused = true;
    let surface: UsageSurface = 'onboarding';
    let changed = () => {};
    const unsubscribe = vi.fn();
    const view = render(
      <AccountUsageReporter
        getSurface={() => surface}
        isCurrentAccount={() => true}
        subscribeSurfaceChanges={(listener) => {
          changed = listener;
          return unsubscribe;
        }}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12000);
      surface = 'product';
      changed();
    });
    expect(events().slice(-2)).toMatchObject([
      { surface: 'onboarding', foregroundMsDelta: 12000 },
      { surface: 'product', foregroundMsDelta: 0 },
    ]);
    await act(async () => {
      view.unmount();
    });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
  it('does not send an old account batch after identity changes', async () => {
    focused = true;
    let current = true;
    const view = render(
      <AccountUsageReporter
        getSurface={() => 'product'}
        isCurrentAccount={() => current}
      />,
    );
    await act(async () => {});
    expect(transport.record).toHaveBeenCalledTimes(1);
    current = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    await act(async () => {
      view.unmount();
    });
    expect(transport.record).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('excludes hidden time, opens a fresh visit on reentry and ignores events after unmount', async () => {
    focused = true;
    const view = render(
      <AccountUsageReporter
        getSurface={() => 'product'}
        isCurrentAccount={() => true}
      />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300000);
    });
    expect(events().map((e) => e.kind)).toEqual(['opened', 'closed']);
    await act(async () => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(events()[2]?.visitId).not.toBe(events()[0]?.visitId);
    await act(async () => {
      view.unmount();
    });
    const count = events().length;
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(120000);
    expect(events()).toHaveLength(count);
    expect(vi.getTimerCount()).toBe(0);
  });
});
