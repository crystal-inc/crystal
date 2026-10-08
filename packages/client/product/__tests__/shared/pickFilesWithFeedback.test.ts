import { afterEach, describe, expect, it, vi } from 'vitest';
import { notify } from '@repo/ui-kit/feedback/notify';
import { pickFiles as hostPickFiles } from '../_setup/clientHost';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

afterEach(() => vi.clearAllMocks());

describe('pickFilesWithFeedback', () => {
  it('returns a selected file without reporting an error', async () => {
    const file = { name: 'library.fig', toFile: vi.fn() };
    hostPickFiles.mockResolvedValueOnce({ status: 'selected', files: [file] });

    await expect(
      pickFilesWithFeedback({ selection: 'single' }),
    ).resolves.toEqual([file]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('keeps cancellation silent', async () => {
    hostPickFiles.mockResolvedValueOnce({ status: 'cancelled' });

    await expect(
      pickFilesWithFeedback({ selection: 'single' }),
    ).resolves.toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it('reports a picker failure', async () => {
    hostPickFiles.mockResolvedValueOnce({
      status: 'failed',
      code: 'system',
      retryable: true,
    });

    await expect(
      pickFilesWithFeedback({ selection: 'single' }),
    ).resolves.toBeNull();
    expect(notify).toHaveBeenCalledWith('Could not open the file picker.', {
      severity: 'error',
    });
  });
});
