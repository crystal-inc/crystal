import { renderSignedInWithRouter as render } from '@test/_helpers/renderSignedInWithRouter';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from '@testing-library/react';
import {
  DEV_TRACE_CHANNELS,
  devTrace,
  getDevTraceStore,
  installDevTrace,
} from '@repo/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { filterBackgroundSnapshotSpy } = vi.hoisted(() => ({
  filterBackgroundSnapshotSpy: vi.fn(),
}));

vi.mock(
  '@/features/editor/devtools/tabs/logs/traceRecorder',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/editor/devtools/tabs/logs/traceRecorder')
      >();
    return {
      ...actual,
      filterBackgroundSnapshot: (
        ...args: Parameters<typeof actual.filterBackgroundSnapshot>
      ) => {
        filterBackgroundSnapshotSpy();
        return actual.filterBackgroundSnapshot(...args);
      },
    };
  },
);

import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { BACKGROUND_HISTORY_RENDER_LIMIT } from '@/features/editor/devtools/tabs/logs/components/BackgroundHistory';
import { setProfilerBackend } from '@/features/editor/devtools/tabs/performance/frameMetricsBus';

function toggleDevtools(): void {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'P',
        metaKey: true,
        shiftKey: true,
      }),
    );
  });
}

function renderLogs(): void {
  render(<EditorDevtools />);
  toggleDevtools();
  fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));
}

function setClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
}

async function clickAndFlush(name: string | RegExp): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-07-24T12:00:00.000Z'));
  filterBackgroundSnapshotSpy.mockClear();
  installDevTrace({ installationId: 'logs-dom-test' });
  setProfilerBackend('render-core');
});

afterEach(() => {
  cleanup();
  getDevTraceStore()?.dispose();
  setProfilerBackend('loading');
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('LogsTab', () => {
  it('checks every registered trace channel by default', () => {
    renderLogs();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(DEV_TRACE_CHANNELS.length);
    expect(
      checkboxes.every((checkbox) => (checkbox as HTMLInputElement).checked),
    ).toBe(true);
  });

  it('selects none and all registered trace channels', () => {
    renderLogs();

    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    expect(
      screen
        .getAllByRole('checkbox')
        .every((checkbox) => !(checkbox as HTMLInputElement).checked),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(
      screen
        .getAllByRole('checkbox')
        .every((checkbox) => (checkbox as HTMLInputElement).checked),
    ).toBe(true);
  });

  it('keeps the channel legend as a direct fieldset child', () => {
    renderLogs();

    const fieldset = screen.getByRole('group', { name: 'Trace channels' });
    expect(fieldset.querySelector('legend')?.parentElement).toBe(fieldset);
  });

  it('freezes channel controls and changes Start to Stop while recording', () => {
    renderLogs();

    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'All' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'None' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      screen
        .getAllByRole('checkbox')
        .every((checkbox) => (checkbox as HTMLInputElement).disabled),
    ).toBe(true);
  });

  it('updates the visible matching-event count only on the 100 ms tick', () => {
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'pointer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));

    act(() => {
      devTrace('pointer.down');
      devTrace('creation.pointer-down');
      vi.advanceTimersByTime(99);
    });
    expect(screen.getByText('Recording · 0 events')).toBeTruthy();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText('Recording · 1 event')).toBeTruthy();
  });

  it('keeps recording while Performance is selected and while the dialog is closed', () => {
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Performance' }));

    act(() => devTrace('creation.pointer-down'));
    toggleDevtools();
    act(() => devTrace('pointer.up'));
    toggleDevtools();
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));

    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.getByText('Recording · 2 events')).toBeTruthy();
  });

  it('adds an exact zero-entry completed row when Stop is pressed', () => {
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => vi.advanceTimersByTime(250));

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

    const row = screen.getByRole('listitem', { name: 'Completed recording' });
    expect(row.textContent).toContain('0 events');
    expect(row.textContent).toContain('250 ms');
    expect(row.textContent).toContain(`${DEV_TRACE_CHANNELS.length} channels`);
  });

  it('does not render background entries until history is opened', () => {
    act(() => devTrace('creation.pointer-down', { pointerId: 7 }));
    renderLogs();

    expect(
      screen.queryByRole('region', { name: 'Background trace history' }),
    ).toBeNull();
    expect(screen.queryByText('creation.pointer-down')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));
    expect(
      screen.getByRole('region', { name: 'Background trace history' })
        .textContent,
    ).toContain('creation.pointer-down');
  });

  it('keeps an opened history snapshot fixed until Refresh', () => {
    act(() => devTrace('creation.first'));
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));

    act(() => devTrace('creation.second'));
    expect(screen.queryByText('creation.second')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh history' }));
    expect(screen.getByText('creation.second')).toBeTruthy();
  });

  it('renders only the newest history window while copying every filtered entry', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    setClipboard(writeText);
    const totalEntries = BACKGROUND_HISTORY_RENDER_LIMIT + 5;
    act(() => {
      for (let index = 1; index <= totalEntries; index += 1) {
        devTrace(`creation.event-${index}`);
      }
    });
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));

    const renderedRows = within(
      screen.getByRole('list', { name: 'Background trace entries' }),
    ).getAllByRole('listitem');
    expect(renderedRows).toHaveLength(BACKGROUND_HISTORY_RENDER_LIMIT);
    expect(renderedRows[0]!.textContent).toContain('creation.event-6');
    expect(renderedRows.at(-1)!.textContent).toContain(
      `creation.event-${totalEntries}`,
    );
    expect(
      screen.getByText(
        `Showing newest ${BACKGROUND_HISTORY_RENDER_LIMIT} of ${totalEntries} entries.`,
      ),
    ).toBeTruthy();

    await clickAndFlush('Copy history JSON');
    const copied = JSON.parse(writeText.mock.calls[0]![0]) as {
      entryCount: number;
      firstSequence: number;
      lastSequence: number;
      entries: Array<{ sequence: number; event: string }>;
    };
    expect(copied.entryCount).toBe(totalEntries);
    expect(copied.firstSequence).toBe(1);
    expect(copied.lastSequence).toBe(totalEntries);
    expect(copied.entries).toHaveLength(totalEntries);
    expect(copied.entries[0]!.event).toBe('creation.event-1');
    expect(copied.entries.at(-1)!.event).toBe(`creation.event-${totalEntries}`);
  });

  it('does not refilter or rebuild open history entries for count and hidden performance renders', () => {
    act(() => devTrace('creation.pointer-down', { pointerId: 7 }));
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const historyEntry = screen
      .getByText('creation.pointer-down')
      .closest('li');
    filterBackgroundSnapshotSpy.mockClear();

    act(() => {
      devTrace('creation.pointer-move');
      vi.advanceTimersByTime(100);
    });

    expect(filterBackgroundSnapshotSpy).not.toHaveBeenCalled();
    expect(screen.getByText('creation.pointer-down').closest('li')).toBe(
      historyEntry,
    );

    fireEvent.click(performanceTab);
    act(() => setProfilerBackend('loading'));

    expect(filterBackgroundSnapshotSpy).not.toHaveBeenCalled();
  });

  it('filters the fixed history snapshot and copied history by selected channels', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    setClipboard(writeText);
    act(() => {
      devTrace('creation.pointer-down');
      devTrace('pointer.move');
    });
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'None' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'creation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));

    expect(screen.getByText('creation.pointer-down')).toBeTruthy();
    expect(screen.queryByText('pointer.move')).toBeNull();

    await clickAndFlush('Copy history JSON');
    const copied = JSON.parse(writeText.mock.calls[0]![0]) as {
      kind: string;
      entries: Array<{ channel: string }>;
    };
    expect(copied.kind).toBe('crystal-dev-trace-history');
    expect(copied.entries.map((entry) => entry.channel)).toEqual(['creation']);
  });

  it('copies recording metadata and entries as a versioned JSON envelope', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    setClipboard(writeText);
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => devTrace('creation.pointer-down', { pointerId: 7 }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

    await clickAndFlush('Copy recording JSON');

    const copied = JSON.parse(writeText.mock.calls[0]![0]) as {
      version: number;
      kind: string;
      entryCount: number;
      channels: readonly string[];
      entries: Array<{ event: string; details: { pointerId: number } }>;
    };
    expect(copied).toMatchObject({
      version: 1,
      kind: 'crystal-dev-trace-recording',
      entryCount: 1,
      channels: DEV_TRACE_CHANNELS,
    });
    expect(copied.entries).toEqual([
      expect.objectContaining({
        event: 'creation.pointer-down',
        details: { pointerId: 7 },
      }),
    ]);
  });

  it('shows a clipboard rejection without deleting the recording', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('clipboard denied')));
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

    await clickAndFlush('Copy recording JSON');

    expect(screen.getByRole('alert').textContent).toContain('clipboard denied');
    expect(
      screen.getByRole('listitem', { name: 'Completed recording' }),
    ).toBeTruthy();
  });

  it('shows a synchronous clipboard failure without deleting the recording', async () => {
    setClipboard(
      vi.fn(() => {
        throw new Error('clipboard threw synchronously');
      }),
    );
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

    await clickAndFlush('Copy recording JSON');

    expect(screen.getByRole('alert').textContent).toContain(
      'clipboard threw synchronously',
    );
    expect(
      screen.getByRole('listitem', { name: 'Completed recording' }),
    ).toBeTruthy();
  });

  it('clears successful copy confirmation after exactly two seconds', async () => {
    setClipboard(vi.fn().mockResolvedValue(undefined));
    act(() => devTrace('creation.pointer-down'));
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Open history' }));
    await clickAndFlush('Copy history JSON');

    expect(screen.getByRole('status').textContent).toContain('Copied');
    act(() => vi.advanceTimersByTime(1_999));
    expect(screen.getByRole('status').textContent).toContain('Copied');
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('deletes one completed recording', () => {
    renderLogs();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete recording' }));

    expect(
      screen.queryByRole('listitem', { name: 'Completed recording' }),
    ).toBeNull();
  });

  it('clears every completed recording', () => {
    renderLogs();
    for (let index = 0; index < 2; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    }
    expect(
      screen.getAllByRole('listitem', { name: 'Completed recording' }),
    ).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Clear recordings' }));

    expect(
      screen.queryByRole('listitem', { name: 'Completed recording' }),
    ).toBeNull();
  });

  it('keeps Logs available while the performance backend is loading', () => {
    setProfilerBackend('loading');
    renderLogs();

    expect(screen.getByRole('group', { name: 'Trace channels' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  it('renders a non-throwing off state when no trace store is installed', () => {
    getDevTraceStore()?.dispose();

    expect(() => renderLogs()).not.toThrow();
    expect(screen.getByText('Tracing is off')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Trace channels' })).toBeNull();
  });

  it('starts collecting when tracing is turned on from the off state', () => {
    getDevTraceStore()?.dispose();
    renderLogs();

    fireEvent.click(screen.getByRole('button', { name: 'Start tracing' }));

    expect(getDevTraceStore()).not.toBeNull();
    expect(screen.getByRole('group', { name: 'Trace channels' })).toBeTruthy();
  });

  it('counts live events after tracing is enabled and re-enabled without remounting', () => {
    getDevTraceStore()?.dispose();
    renderLogs();

    for (let cycle = 0; cycle < 2; cycle += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Start tracing' }));
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      act(() => {
        devTrace('design-agent.look-phase', { elapsedMs: 10 });
        vi.advanceTimersByTime(99);
      });
      expect(screen.getByText('Recording · 0 events')).toBeTruthy();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByText('Recording · 1 event')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Stop tracing' }));
    }
  });

  it('stops collecting when tracing is turned off, and captures nothing after', () => {
    renderLogs();

    fireEvent.click(screen.getByRole('button', { name: 'Stop tracing' }));
    devTrace('interaction.after-stop', { ignored: true });

    expect(getDevTraceStore()).toBeNull();
    expect(screen.getByText('Tracing is off')).toBeTruthy();
  });
});
