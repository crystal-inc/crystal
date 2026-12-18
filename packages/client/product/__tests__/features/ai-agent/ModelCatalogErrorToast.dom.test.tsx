import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts, notify } from '@repo/ui-kit/feedback/notify';
import {
  ModelCatalogErrorToast,
  MODEL_CATALOG_ERROR_MESSAGE,
} from '@/features/ai-agent/ui/ModelCatalogErrorToast';

vi.mock('@repo/ui-kit/feedback/notify', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/ui-kit/feedback/notify')>();
  return { ...actual, notify: vi.fn(actual.notify) };
});

afterEach(() => {
  cleanup();
  clearAllToasts();
});

it('shares one temporary, dismissible model error across surfaces and reloads both', async () => {
  const user = userEvent.setup();
  const first = vi.fn();
  const second = vi.fn();
  render(
    <>
      <Toaster />
      <ModelCatalogErrorToast onReload={first} />
      <ModelCatalogErrorToast onReload={second} />
    </>,
  );
  await screen.findByText(MODEL_CATALOG_ERROR_MESSAGE);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(vi.mocked(notify).mock.calls.at(-1)?.[1]).toMatchObject({
    durationMs: 10_000,
    dismissible: true,
  });
  await user.click(screen.getByRole('button', { name: 'Reload' }));
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
  await user.click(
    screen.getByRole('button', { name: 'Dismiss notification' }),
  );
  await waitFor(() =>
    expect(screen.queryByText(MODEL_CATALOG_ERROR_MESSAGE)).toBeNull(),
  );
  render(<ModelCatalogErrorToast />);
  expect(notify).toHaveBeenCalledTimes(1);
});
