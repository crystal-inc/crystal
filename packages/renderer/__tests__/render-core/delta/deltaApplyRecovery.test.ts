import { describe, expect, it, vi } from 'vitest';
import { applyDeltaWithRecovery } from '../../../src/render-core/delta/deltaApplyRecovery';
import type { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import {
  HEADER_OFFSETS,
  HEADER_SIZE,
} from '../../../src/render-core/generated/deltaLayoutV2';

describe('applyDeltaWithRecovery', () => {
  it('reports the wire version read where the generated layout places it', () => {
    const buf = new ArrayBuffer(HEADER_SIZE);
    new DataView(buf).setUint16(HEADER_OFFSETS.version, 0xbeef, true);
    const captureApplyResult = vi.fn(() => () => undefined);
    applyDeltaWithRecovery(
      {
        captureApplyResult,
        isDestroyed: () => false,
        isReloadRequired: () => false,
        armBulk: () => undefined,
        beforeBulkApply: () => undefined,
        wake: () => undefined,
        trackPending: () => undefined,
        signalReloadRequired: () => undefined,
      },
      { applyDeltas: () => 0 } as unknown as RenderCoreHost,
      {} as DeltaSerializerV2,
      buf,
    );
    expect(captureApplyResult).toHaveBeenCalledWith(false, 0xbeef);
  });

  it('reports no version for a buffer too short to hold one', () => {
    const captureApplyResult = vi.fn(() => () => undefined);
    applyDeltaWithRecovery(
      {
        captureApplyResult,
        isDestroyed: () => false,
        isReloadRequired: () => false,
        armBulk: () => undefined,
        beforeBulkApply: () => undefined,
        wake: () => undefined,
        trackPending: () => undefined,
        signalReloadRequired: () => undefined,
      },
      { applyDeltas: () => 0 } as unknown as RenderCoreHost,
      {} as DeltaSerializerV2,
      new ArrayBuffer(HEADER_OFFSETS.version + 1),
    );
    expect(captureApplyResult).toHaveBeenCalledWith(false, -1);
  });
});
