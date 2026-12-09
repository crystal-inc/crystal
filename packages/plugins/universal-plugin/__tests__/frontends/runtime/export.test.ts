import { describe, it, expect } from 'vitest';
import {
  createExport,
  ExportEmptyError,
  type ExportPort,
} from '../../../src/frontends/runtime/export';

/** A port that resolves whatever the test hands it — for the never-silent empty guard. */
function fixedPort(result: Uint8Array | string): ExportPort {
  return { exportNode: async () => result };
}

describe('createExport (layer D neutral capability)', () => {
  it('rejects both empty bytes and an empty string with a typed error', async () => {
    const bytes = createExport(fixedPort(new Uint8Array(0)));
    await expect(
      bytes.exportNode('gone', { format: 'png' }),
    ).rejects.toBeInstanceOf(ExportEmptyError);

    const text = createExport(fixedPort(''));
    await expect(
      text.exportNode('gone', { format: 'svg' }),
    ).rejects.toBeInstanceOf(ExportEmptyError);
  });
});
