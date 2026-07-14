import { beforeEach, describe, expect, it, vi } from 'vitest';

const save = vi.fn();
const writeFile = vi.fn();
vi.mock('@/shared/host/isTauri', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

import { saveFile } from '@/shared/utils/saveFile';

describe('saveFile native result', () => {
  beforeEach(() => vi.clearAllMocks());

  it('distinguishes dialog cancellation from a saved file', async () => {
    save.mockResolvedValueOnce(null);
    await expect(saveFile('x', 'x.svg', 'image/svg+xml')).resolves.toBe('cancelled');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('returns failed when the host write rejects', async () => {
    save.mockResolvedValueOnce('/tmp/x.png');
    writeFile.mockRejectedValueOnce(new Error('disk full'));
    await expect(saveFile(new Uint8Array([1]), 'x.png', 'image/png')).resolves.toBe('failed');
  });
});
