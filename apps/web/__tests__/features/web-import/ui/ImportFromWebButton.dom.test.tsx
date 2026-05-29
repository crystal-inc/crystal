import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ImportFromWebButton } from '@/features/web-import/ui/ImportFromWebButton';
import { sampleTree } from '../convert/fixtures/sampleTree';

// Mock ONLY the network I/O boundary. The real `importWebPage` orchestration
// (convert → open WorkspaceDoc via fake-indexeddb → insert) runs end-to-end.
const renderWebLayers = vi.fn();
vi.mock('@/features/web-import/api/captureClient', () => ({
  renderWebLayers: (url: string, width?: number) => renderWebLayers(url, width),
}));

describe('ImportFromWebButton', () => {
  beforeEach(() => {
    renderWebLayers.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
  });

  it('imports the typed URL into a fresh workspace and reports the id', async () => {
    renderWebLayers.mockResolvedValue(sampleTree);
    const onImported = vi.fn();
    const user = userEvent.setup();

    render(<ImportFromWebButton onImported={onImported} />);

    const input = screen.getByPlaceholderText('https://example.com');
    await user.type(input, 'https://example.com');
    await user.click(screen.getByRole('button', { name: 'Import from web' }));

    await waitFor(() =>
      expect(onImported).toHaveBeenCalledWith(expect.any(String)),
    );
    expect(renderWebLayers).toHaveBeenCalledWith('https://example.com', undefined);
  });

  it('surfaces an error and does not navigate when capture rejects', async () => {
    renderWebLayers.mockRejectedValue(new Error('Failed to reach the page'));
    const onImported = vi.fn();
    const user = userEvent.setup();

    render(<ImportFromWebButton onImported={onImported} />);

    await user.type(
      screen.getByPlaceholderText('https://example.com'),
      'https://broken.example',
    );
    await user.click(screen.getByRole('button', { name: 'Import from web' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Failed to reach the page');
    expect(onImported).not.toHaveBeenCalled();
  });

  it('disables the button until a URL is entered', () => {
    render(<ImportFromWebButton onImported={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Import from web' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
