import { renderSignedInWithRouter as render } from '@test/_helpers/renderSignedInWithRouter';
import { FullProductAccess } from '../../features/product-access/_fullProductAccess';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import {
  registerFrameMetricsHandler,
  setProfilerBackend,
} from '@/features/editor/devtools/tabs/performance/frameMetricsBus';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
import type { ProfileRecordingHost } from '@/platform';

function fakeProfileRecordingHost(): ProfileRecordingHost {
  return {
    begin: vi.fn(async () => ({
      sessionId: 'session-1',
      path: '/tmp/crystal-profile-session-1.ndjson',
    })),
    append: vi.fn(async () => {}),
    finish: vi.fn(async () => '/tmp/crystal-profile-session-1.ndjson'),
  };
}

function toggleDevtools(modifier: 'meta' | 'ctrl' = 'meta'): void {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'P',
        metaKey: modifier === 'meta',
        ctrlKey: modifier === 'ctrl',
        shiftKey: true,
      }),
    );
  });
}

function openDevtools(): void {
  toggleDevtools();
  expect(screen.getByRole('dialog', { name: 'Editor devtools' })).toBeTruthy();
}

beforeEach(() => {
  window.localStorage.clear();
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
});

afterEach(() => {
  cleanup();
  setProfilerBackend('loading');
  useCanvasPreferencesStore.getState().setAutocompletePropagation(true);
});

describe('EditorDevtools', () => {
  it('measures frames only while the devtools are open', () => {
    const watching: boolean[] = [];
    registerFrameMetricsHandler((next) => watching.push(next));
    try {
      render(
        <EditorDevtools profileRecordingHost={fakeProfileRecordingHost()} />,
      );
      // Mounted but closed: nothing arms the engine's frame sampling.
      expect(watching).toEqual([false]);
      openDevtools();
      expect(watching).toEqual([false, true]);
      toggleDevtools();
      expect(watching).toEqual([false, true, false]);
    } finally {
      registerFrameMetricsHandler(null);
    }
  });

  it('is hidden until Cmd+Shift+P opens it and Ctrl+Shift+P closes it', () => {
    render(<EditorDevtools />);

    expect(
      screen.queryByRole('dialog', { name: 'Editor devtools' }),
    ).toBeNull();

    openDevtools();
    toggleDevtools('ctrl');

    expect(
      screen.queryByRole('dialog', { name: 'Editor devtools' }),
    ).toBeNull();
  });

  it('renders one named dialog with a draggable header and close button', () => {
    render(<EditorDevtools />);
    openDevtools();

    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    expect(dialog.dataset.editorDevtoolsMarker).toBe('CRYSTAL_EDITOR_DEVTOOLS');
    expect(screen.getByText('Editor devtools')).toBeTruthy();
    expect(screen.getByLabelText('Editor devtools drag handle')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Close editor devtools' }),
    );

    expect(
      screen.queryByRole('dialog', { name: 'Editor devtools' }),
    ).toBeNull();
  });

  it('keeps the active Performance controller alive across close and reopen', async () => {
    setProfilerBackend('render-core');
    render(
      <EditorDevtools profileRecordingHost={fakeProfileRecordingHost()} />,
    );
    openDevtools();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'record' }));
    });
    toggleDevtools('ctrl');
    toggleDevtools();

    expect(screen.getByRole('button', { name: 'stop' })).toBeTruthy();
    expect(screen.getByText(/crystal-profile-session-1\.ndjson/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop' }));
    });
  });

  it('keeps active Performance recording through a Performance → Logs → Performance switch', async () => {
    setProfilerBackend('render-core');
    render(
      <EditorDevtools profileRecordingHost={fakeProfileRecordingHost()} />,
    );
    openDevtools();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'record' }));
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Logs' }));

    expect(
      screen.getByRole('tab', { name: 'Logs' }).getAttribute('aria-selected'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'Performance' }));

    expect(
      screen
        .getByRole('tab', { name: 'Performance' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: 'stop' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop' }));
    });
  });

  it('keeps recording controls available without a canvas backend', async () => {
    render(
      <EditorDevtools profileRecordingHost={fakeProfileRecordingHost()} />,
    );
    openDevtools();

    expect(screen.getByText(/canvas inactive/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'record' }).hasAttribute('disabled'),
    ).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'record' }));
    });

    expect(screen.getByText(/React commits: 0/)).toBeTruthy();
    expect(screen.getByText(/canvas frames: 0/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'stop' }));
    });
  });

  it('reports an unavailable continuous recorder instead of arming memory-only capture', () => {
    render(<EditorDevtools />);
    openDevtools();

    expect(screen.getByText(/continuous recording unavailable/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'record' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('defaults to the Performance tab with connected tab semantics', () => {
    render(<EditorDevtools />);
    openDevtools();

    expect(
      screen.getByRole('tablist', { name: 'Editor devtools panels' }),
    ).toBeTruthy();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(performanceTab.tabIndex).toBe(0);
    expect(logsTab.getAttribute('aria-selected')).toBe('false');
    expect(logsTab.tabIndex).toBe(-1);

    const performancePanel = screen.getByRole('tabpanel', {
      name: 'Performance',
    });
    const logsPanel = document.getElementById(
      logsTab.getAttribute('aria-controls')!,
    )!;
    expect(logsPanel.getAttribute('role')).toBe('tabpanel');
    expect(performanceTab.getAttribute('aria-controls')).toBe(
      performancePanel.id,
    );
    expect(logsTab.getAttribute('aria-controls')).toBe(logsPanel.id);
    expect(logsPanel.hidden).toBe(true);
  });

  it('selects the Logs tab by click and displays its real empty tabpanel', () => {
    render(<EditorDevtools />);
    openDevtools();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    fireEvent.click(logsTab);

    expect(performanceTab.getAttribute('aria-selected')).toBe('false');
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    const performancePanel = document.getElementById(
      performanceTab.getAttribute('aria-controls')!,
    )!;
    expect(performancePanel.getAttribute('role')).toBe('tabpanel');
    expect(performancePanel.hidden).toBe(true);
    expect(screen.getByRole('tabpanel', { name: 'Logs' }).hidden).toBe(false);
  });

  it('selects and focuses tabs with ArrowLeft, ArrowRight, Home, and End', () => {
    render(<EditorDevtools />);
    openDevtools();

    const performanceTab = screen.getByRole('tab', { name: 'Performance' });
    const logsTab = screen.getByRole('tab', { name: 'Logs' });
    const autocompleteTab = screen.getByRole('tab', { name: 'Autocomplete' });
    const animationsTab = screen.getByRole('tab', { name: 'Animations' });
    const onboardingTab = screen.getByRole('tab', { name: 'Onboarding' });
    performanceTab.focus();

    fireEvent.keyDown(performanceTab, { key: 'ArrowRight' });
    expect(logsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(logsTab);

    fireEvent.keyDown(logsTab, { key: 'ArrowRight' });
    expect(autocompleteTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(autocompleteTab);

    fireEvent.keyDown(autocompleteTab, { key: 'ArrowRight' });
    expect(animationsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(animationsTab);

    fireEvent.keyDown(animationsTab, { key: 'ArrowRight' });
    expect(onboardingTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(onboardingTab);

    fireEvent.keyDown(onboardingTab, { key: 'ArrowRight' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(performanceTab);

    fireEvent.keyDown(performanceTab, { key: 'ArrowLeft' });
    expect(onboardingTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(onboardingTab);

    fireEvent.keyDown(onboardingTab, { key: 'Home' });
    expect(performanceTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(performanceTab);

    fireEvent.keyDown(performanceTab, { key: 'End' });
    expect(onboardingTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(onboardingTab);
  });

  it('turns the autocomplete propagation measurement flag on and off from its tab', async () => {
    const user = userEvent.setup();
    render(
      <FullProductAccess>
        <EditorDevtools />
      </FullProductAccess>,
    );
    openDevtools();

    await user.click(screen.getByRole('tab', { name: 'Autocomplete' }));
    const flag = screen.getByRole('checkbox', {
      name: 'Propagation (edit endpoint)',
    });
    expect(useCanvasPreferencesStore.getState().autocompletePropagation).toBe(
      true,
    );

    await user.click(flag);
    expect(useCanvasPreferencesStore.getState().autocompletePropagation).toBe(
      false,
    );

    await user.click(flag);
    expect(useCanvasPreferencesStore.getState().autocompletePropagation).toBe(
      true,
    );
  });

  it('opens animation previews and explains how to choose a frame without a canvas', () => {
    render(<EditorDevtools />);
    openDevtools();

    fireEvent.click(screen.getByRole('tab', { name: 'Animations' }));

    expect(screen.getByRole('tabpanel', { name: 'Animations' }).hidden).toBe(
      false,
    );
    expect(
      screen.getByText('Select a frame or an element inside it on the canvas.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Read' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('moves the dialog when the header is dragged', () => {
    render(<EditorDevtools />);
    openDevtools();

    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    const header = screen.getByLabelText('Editor devtools drag handle');
    const startLeft = dialog.style.left;

    fireEvent.pointerDown(header, { clientX: 700, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 500, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(header, { clientX: 500, clientY: 180, pointerId: 1 });

    expect(dialog.style.left).not.toBe(startLeft);
    expect(dialog.style.top).toBeTruthy();
  });

  it('drags the panel from its clamped position and retains that position between tabs', async () => {
    vi.stubGlobal('innerWidth', 1600);
    vi.stubGlobal('innerHeight', 900);
    try {
      localStorage.setItem('editor-devtools-pos', '{"x":2000,"y":90}');
      const user = userEvent.setup();
      render(<EditorDevtools />);
      openDevtools();

      const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
      const header = screen.getByLabelText('Editor devtools drag handle');
      const startX = Number.parseFloat(dialog.style.left);
      const startY = Number.parseFloat(dialog.style.top);
      await user.pointer([
        { target: header, keys: '[MouseLeft>]', coords: { clientX: startX + 20, clientY: startY + 10 } },
        { target: header, coords: { clientX: startX - 44, clientY: startY + 50 } },
        { keys: '[/MouseLeft]' },
      ]);

      expect(dialog.style.left).toBe(`${startX - 64}px`);
      expect(dialog.style.top).toBe(`${startY + 40}px`);
      expect(JSON.parse(localStorage.getItem('editor-devtools-pos')!)).toEqual({ x: startX - 64, y: startY + 40 });
      await user.click(screen.getByRole('tab', { name: 'Logs' }));
      expect(dialog.style.left).toBe(`${startX - 64}px`);
      await user.click(screen.getByRole('tab', { name: 'Performance' }));
      expect(dialog.style.left).toBe(`${startX - 64}px`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([null, '{"x":200,"y":8}'])('opens below the window titlebar, including a previously saved top-edge position (%s)', async (saved) => {
    if (saved) localStorage.setItem('editor-devtools-pos', saved);
    const user = userEvent.setup();
    render(<EditorDevtools />);
    openDevtools();

    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    expect(dialog.style.top).toBe('58px');
    await user.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(dialog.style.top).toBe('58px');
  });

  it('persists the dragged position under editor-devtools-pos', () => {
    const { unmount } = render(<EditorDevtools />);
    openDevtools();

    const header = screen.getByLabelText('Editor devtools drag handle');
    fireEvent.pointerDown(header, { clientX: 700, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(header, { clientX: 500, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(header, { clientX: 500, clientY: 180, pointerId: 1 });

    const persisted = window.localStorage.getItem('editor-devtools-pos');
    expect(persisted).not.toBeNull();
    unmount();

    render(<EditorDevtools />);
    openDevtools();

    const position = JSON.parse(persisted!) as { x: number; y: number };
    const dialog = screen.getByRole('dialog', { name: 'Editor devtools' });
    expect(dialog.style.left).toBe(`${position.x}px`);
    expect(dialog.style.top).toBe(`${position.y}px`);
  });
});
