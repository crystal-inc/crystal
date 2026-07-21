import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FigmaImportResult } from '@/features/figma-import';

// Mock ONLY the boundaries: the (binary) `.fig` parse, navigation, and the
// IDB-backed workspace index. The picker's warning-gate logic runs for real.
const importFigFile = vi.fn<(file: File) => Promise<FigmaImportResult>>();
vi.mock('@/features/figma-import', () => ({ importFigFile: (f: File) => importFigFile(f) }));

const navigate = vi.fn();
vi.mock('@/navigation/RouterProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/navigation/RouterProvider')>();
  return { ...actual, useNavigation: () => ({ navigate, route: { screen: 'picker' } }) };
});

vi.mock('@/features/editor/core/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/editor/core/hooks')>();
  return {
    ...actual,
    useWorkspaceIndex: () => ({
      entries: [],
      createWorkspace: vi.fn(),
      removeWorkspace: vi.fn(),
      renameWorkspace: vi.fn(),
    }),
  };
});

import { WorkspacePicker } from '@/features/workspace-picker/WorkspacePicker';

function renderPicker() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkspacePicker />
    </QueryClientProvider>,
  );
}

async function uploadFig(container: HTMLElement) {
  const user = userEvent.setup();
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(input, new File(['fig-bytes'], 'design.fig'));
  return user;
}

describe('WorkspacePicker — .fig import warning gate', () => {
  beforeEach(() => {
    importFigFile.mockReset();
    navigate.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => cleanup());

  it('navigates immediately on a clean import (no warnings)', async () => {
    importFigFile.mockResolvedValue({ workspaceId: 'ws-clean', warnings: [] });

    const { container } = renderPicker();
    await uploadFig(container);

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ screen: 'editor', workspaceId: 'ws-clean' }),
    );
    // No amber summary shown.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows an amber summary and waits for "Open workspace" when warnings exist', async () => {
    importFigFile.mockResolvedValue({
      workspaceId: 'ws-lossy',
      warnings: [
        { feature: 'Blend mode', reason: 'Blend mode "LINEAR_BURN" isn\'t supported and was set to Normal' },
        { feature: 'Layer type', reason: '"Flow" (CONNECTOR) isn\'t a supported layer type and was skipped' },
      ],
    });

    const { container } = renderPicker();
    await uploadFig(container);

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Imported with 2 warnings');
    expect(status.textContent).toContain('LINEAR_BURN');
    expect(status.textContent).toContain('CONNECTOR');
    // Navigation is gated — the user must see the losses first.
    expect(navigate).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open workspace' }));
    expect(navigate).toHaveBeenCalledWith({ screen: 'editor', workspaceId: 'ws-lossy' });
  });
});
