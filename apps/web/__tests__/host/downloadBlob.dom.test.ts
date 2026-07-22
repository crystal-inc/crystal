import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '../../src/host/downloadBlob';

describe('downloadBlob cleanup', () => {
  const createObjectURL = vi.fn(() => 'blob:test');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('revokes the object URL when anchor creation fails', () => {
    vi.spyOn(document, 'createElement').mockImplementation(() => {
      throw new Error('document unavailable');
    });

    expect(() => downloadBlob('data', 'file.txt')).toThrow('document unavailable');
    expect(revokeObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  it('removes the anchor and revokes the URL when insertion fails', () => {
    const anchor = document.createElement('a');
    const remove = vi.spyOn(anchor, 'remove');
    vi.spyOn(document, 'createElement').mockReturnValue(anchor);
    vi.spyOn(document.body, 'appendChild').mockImplementation(() => {
      throw new Error('insertion blocked');
    });

    expect(() => downloadBlob('data', 'file.txt')).toThrow('insertion blocked');
    expect(remove).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });
});
