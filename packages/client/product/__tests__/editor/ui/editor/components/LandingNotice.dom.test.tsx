import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import type { LandingPort, LandingProgress } from '@repo/renderer';
import { PASTE_LANDING_LABEL } from '@repo/renderer';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { LandingNotice } from '@/features/editor/ui/editor/components/LandingNotice';
import { INSERT_FROM_BROWSER_LABEL } from '@/features/editor/core/operations/insertCapturedLayers';

afterEach(() => {
  act(() => publishCurrentCanvasEngine(null));
  clearAllToasts();
  cleanup();
  vi.useRealTimers();
});

function engineWithLandings() {
  const listeners = new Set<(progress: LandingProgress) => void>();
  const landings = {
    subscribe: (listener: (progress: LandingProgress) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as LandingPort;
  const emit = (progress: Partial<LandingProgress>) =>
    act(() => {
      for (const listener of listeners)
        listener({
          id: 1,
          source: 'explicit',
          label: PASTE_LANDING_LABEL,
          phase: 'processing',
          nodes: 1200,
          done: 0,
          ...progress,
        });
    });
  act(() =>
    publishCurrentCanvasEngine({
      id: 'engine',
      landings,
    } as unknown as CanvasEngineResetPort),
  );
  return { emit };
}

it('says a slow paste is coming, and stops once it is on the canvas', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <>
      <Toaster />
      <LandingNotice />
    </>,
  );
  const { emit } = engineWithLandings();
  emit({ phase: 'processing' });
  expect(screen.queryByText('Pasting…')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(await screen.findByText('Pasting…')).toBeTruthy();
  vi.useRealTimers();
  emit({ phase: 'revealed' });
  await waitFor(() => expect(screen.queryByText('Pasting…')).toBeNull());
});

it('shows nothing for a landing that finishes at once or that no one waits on', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <>
      <Toaster />
      <LandingNotice />
    </>,
  );
  const { emit } = engineWithLandings();
  emit({ phase: 'processing' });
  emit({ phase: 'revealed' });
  emit({ id: 2, source: 'detected', label: undefined, phase: 'processing' });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByText('Pasting…')).toBeNull();
});

it('shows nothing for an insert from the browser, which holds its own place', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <>
      <Toaster />
      <LandingNotice />
    </>,
  );
  const { emit } = engineWithLandings();
  emit({ label: INSERT_FROM_BROWSER_LABEL, phase: 'processing' });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByText('Inserting page…')).toBeNull();
});
