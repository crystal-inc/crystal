import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { renderTokensPanel } from '../_tokensPanelHarness';
import { addTestSet } from '../../../_tokenTestUtils';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
import { saveFile } from '@/platform/saveFile';

afterEach(() => {
  cleanup();
  clearAllToasts();
  vi.mocked(saveFile).mockReset();
});

describe('Tokens file actions', () => {
  it('reports an invalid import selected from the header without changing the store', async () => {
    const file = new File(['{ not json'], 'broken.json', {
      type: 'application/json',
    });
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: file.name,
          size: file.size,
          mediaType: file.type,
          toFile: async () => file,
        },
      ],
    });
    const { user, doc } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Import tokens' }));
    await waitFor(() =>
      expect(getToastsSnapshot().at(-1)).toMatchObject({
        severity: 'error',
        message: expect.stringContaining('broken.json'),
      }),
    );
    expect(doc.tokenStore.getSets().size).toBe(0);
  });

  it('offers import and export in an empty document', async () => {
    await renderTokensPanel();
    expect(screen.getByRole('button', { name: 'Import tokens' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export tokens' })).toBeTruthy();
  });

  it('exports the full canonical token store from the header', async () => {
    const { user } = await renderTokensPanel({
      setup: (doc) => {
        addTestSet(doc.tokenStore, {
          id: 'core',
          name: 'Core',
          tokens: {
            ink: {
              name: 'ink',
              type: 'color',
              value: { type: 'color', source: '#111318ff' },
            },
          },
        });
      },
    });
    await user.click(screen.getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('button', { name: 'Import tokens' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Export tokens' }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    const [contents, filename, mediaType] = vi.mocked(saveFile).mock.calls[0]!;
    expect(filename).toBe('tokens.crystal.json');
    expect(mediaType).toBe('application/json');
    expect(JSON.parse(String(contents))).toMatchObject({
      kind: 'crystal-token-store',
      tokenSets: { core: { name: 'Core' } },
    });
  });

  it('reports an export that fails', async () => {
    vi.mocked(saveFile).mockRejectedValueOnce(new Error('disk full'));
    const { user } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Export tokens' }));
    await waitFor(() =>
      expect(getToastsSnapshot().at(-1)).toMatchObject({
        severity: 'error',
        message: 'Could not export tokens',
      }),
    );
  });
});
