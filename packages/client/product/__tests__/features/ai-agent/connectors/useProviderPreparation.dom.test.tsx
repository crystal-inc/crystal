import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ProviderPreparationProgress } from '@/platform';
import { afterEach, expect, it, vi } from 'vitest';
import { useProviderPreparation } from '@/features/ai-agent/connectors/core/hooks/useProviderPreparation';

afterEach(cleanup);

it('prepares an ACP agent: reports progress, becomes ready, then calls onPrepared', async () => {
  const onPrepared = vi.fn();
  let finish: (() => void) | undefined;
  const prepareAgent = vi.fn(
    async (
      id: `acp:${string}`,
      report: (progress: ProviderPreparationProgress) => void,
    ) => {
      expect(id).toBe('acp:gemini');
      report({ phase: 'downloading', receivedBytes: 5, totalBytes: 10 });
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    },
  );
  const { result } = renderHook(() =>
    useProviderPreparation(
      prepareAgent,
      'acp:gemini' as const,
      'Gemini CLI',
      onPrepared,
    ),
  );
  let pending: Promise<boolean> | undefined;
  act(() => {
    pending = result.current.start();
  });
  await waitFor(() =>
    expect(result.current.progress).toEqual({
      phase: 'downloading',
      receivedBytes: 5,
      totalBytes: 10,
    }),
  );
  await act(async () => {
    finish!();
    expect(await pending).toBe(true);
  });
  expect(result.current.progress).toEqual({ phase: 'ready' });
  expect(onPrepared).toHaveBeenCalledOnce();
});

it('names the agent in the insufficient-space message', async () => {
  const prepareAgent = async (): Promise<void> => {
    throw new Error('PROVIDER_INSUFFICIENT_SPACE');
  };
  const { result } = renderHook(() =>
    useProviderPreparation(prepareAgent, 'acp:gemini' as const, 'Gemini CLI'),
  );
  await act(async () => {
    await result.current.start();
  });
  await waitFor(() =>
    expect(result.current.error).toBe(
      'There isn’t enough free space for Gemini CLI. Free some space and try again.',
    ),
  );
});

it('refreshes the catalog when a native install finishes after the row unmounts', async () => {
  let finish!: () => void;
  const installation = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const refresh = vi.fn();
  const { result, unmount } = renderHook(() =>
    useProviderPreparation(
      () => installation,
      'acp:example',
      'Example',
      refresh,
    ),
  );
  let pending: Promise<boolean> | undefined;
  act(() => {
    pending = result.current.start();
  });
  unmount();
  expect(refresh).not.toHaveBeenCalled();
  finish();
  expect(await pending).toBe(true);
  expect(refresh).toHaveBeenCalledOnce();
});
